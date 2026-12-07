// Setup tasks: steps outside the repository (a hosting dashboard, GitHub settings, the client's inbox)
// that a person has to do for each site. site-kit works out which apply, records them as tick boxes in
// the site's SITE.md ("## Setup tasks"), and Claude is told about the open ones at the start of every
// session, by `doctor`, and right after a change adds one.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const SECTION = "## Setup tasks";
const INTRO = "Steps outside this repository. Tick one (`- [x]`) only once the person who did it says it's done, and add the date.";
const WHO = { developer: "Developer", "content editor": "Content editor" };

// `applies` reads the facts from siteFacts(). Keep ids stable: SITE.md records progress by id.
export const TASKS = [
  {
    id: "branch-protection",
    who: "developer",
    applies: () => true,
    text: "On GitHub, protect the production branch: require the site-kit checks and the preview deploy (site-kit README, \"Branch protection\").",
  },
  {
    id: "netlify-forms-detection",
    who: "developer",
    applies: (f) => f.netlifyForms,
    text: "In Netlify, open Forms and choose Enable form detection, then redeploy. Until then the site's forms can't receive anything.",
  },
  {
    id: "netlify-forms-test",
    who: "developer",
    applies: (f) => f.netlifyForms,
    text: "Send one realistic test from each form on a deploy preview, and find it in Netlify under Forms (Verified, or Spam).",
  },
  {
    id: "netlify-forms-notifications",
    who: "developer",
    applies: (f) => f.netlifyForms,
    text: "In Netlify, Forms > Submission notifications: email new submissions to the client's address.",
  },
  {
    id: "netlify-forms-confirm",
    who: "content editor",
    applies: (f) => f.netlifyForms,
    text: "Ask the client to click the confirmation email Netlify sends to the notification address. Nothing is emailed until they do.",
  },
];

// A <form> that Netlify handles: data-netlify="true" (or any value but false) or the bare netlify attribute.
const NETLIFY_FORM = /<form\b[^>]*?\s(?:data-netlify(?!\s*=\s*["']?false)|netlify(?=[\s/>]))/i;
const SOURCE = /\.(njk|html?|md|liquid|11ty\.js)$/i;

function sourceFiles(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (SOURCE.test(name)) out.push(full);
  }
  return out;
}

// Read from the source, not a build, so it's fast enough for a session-start hook.
export function siteFacts(root) {
  return { netlifyForms: sourceFiles(join(root, "src")).some((f) => NETLIFY_FORM.test(readFileSync(f, "utf8"))) };
}

// The id comment can be followed by a note, e.g. "<!-- site-kit:branch-protection --> done 2026-12-08".
const LINE = /^\s*-\s*\[([ xX])\]\s*(.*?)\s*<!--\s*site-kit:([\w-]+)\s*-->.*$/;

// Recorded tasks in SITE.md: id -> { done, line }.
export function recordedTasks(siteMd) {
  const out = new Map();
  for (const line of String(siteMd ?? "").replace(/\r\n/g, "\n").split("\n")) {
    const m = LINE.exec(line);
    if (m) out.set(m[3], { done: m[1].toLowerCase() === "x", line });
  }
  return out;
}

export const taskLine = (task) => `- [ ] ${WHO[task.who]}: ${task.text} <!-- site-kit:${task.id} -->`;

// Every task that applies to this site, with whether SITE.md records it and whether it's ticked.
export function setupStatus(root) {
  const facts = siteFacts(root);
  const siteFile = join(root, "SITE.md");
  const recorded = recordedTasks(existsSync(siteFile) ? readFileSync(siteFile, "utf8") : "");
  return TASKS.filter((t) => t.applies(facts)).map((t) => ({ ...t, label: WHO[t.who], recorded: recorded.has(t.id), done: recorded.get(t.id)?.done ?? false }));
}

// SITE.md with a line added for each applicable task it doesn't record yet. Never removes or unticks.
export function withSetupTasks(siteMd, root) {
  const text = String(siteMd).replace(/\r\n/g, "\n");
  const recorded = recordedTasks(text);
  const facts = siteFacts(root);
  const missing = TASKS.filter((t) => t.applies(facts) && !recorded.has(t.id)).map(taskLine);
  if (!missing.length) return text;
  const lines = text.split("\n");
  const start = lines.findIndex((l) => l.trim() === SECTION);
  if (start === -1) {
    const block = [SECTION, "", INTRO, "", ...missing, ""];
    const before = lines.findIndex((l) => /^## Decisions\s*$/.test(l));
    if (before === -1) return `${text.replace(/\n*$/, "\n\n")}${block.join("\n").replace(/\n$/, "")}\n`;
    lines.splice(before, 0, ...block);
    return lines.join("\n");
  }
  let end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
  if (end === -1) end = lines.length;
  let at = end;
  while (at > start + 1 && lines[at - 1].trim() === "") at--;
  const afterText = !LINE.test(lines[at - 1]) && lines[at - 1].trim() !== "";
  lines.splice(at, 0, ...(afterText ? ["", ...missing] : missing));
  return lines.join("\n");
}

// Open tasks as plain lines, grouped developer first. Empty when nothing is open.
export function describeOpen(status) {
  const open = status.filter((t) => !t.done);
  return ["developer", "content editor"].flatMap((who) => open.filter((t) => t.who === who).map((t) => `${t.label}: ${t.text}${t.recorded ? "" : " (not yet in SITE.md)"}`));
}

// What Claude is told. Names come from SITE.md's "People and roles"; the roles here are generic.
export function claudeBriefing(status) {
  const open = describeOpen(status);
  if (!open.length) return "";
  return [
    `This site has ${open.length} open setup task${open.length === 1 ? "" : "s"} outside the repository (SITE.md, "Setup tasks"):`,
    ...open.map((l) => `- ${l}`),
    "",
    "Tell the user about these early in the session, in plain language, naming who has to do each one (match the role to a name in SITE.md's \"People and roles\"). With a content editor, say which ones need the developer instead of explaining how. Tick a task in SITE.md (`- [x]`, with the date) only when the person says it's done; never tick one yourself. Mention each only once per session unless it blocks the work at hand.",
  ].join("\n");
}
