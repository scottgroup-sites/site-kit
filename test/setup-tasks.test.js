import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { siteFacts, recordedTasks, setupStatus, withSetupTasks, describeOpen, claudeBriefing, TASKS } from "../src/setup/tasks.js";
import { runTasks } from "../src/commands/tasks.js";
import { runHook } from "../src/commands/hook.js";
import { syncFiles } from "../src/commands/sync.js";
import { loadConfig } from "../src/config.js";
import { copyDemo } from "./helpers.js";

const FORM = '<form name="tour" method="POST" action="/contact/" data-netlify="true" netlify-honeypot="bot"><input type="checkbox" name="bot" aria-label="Leave unchecked" hidden><label for="e">Email</label><input id="e" name="email" type="email"><button type="submit">Send</button></form>';
const addNetlifyForm = (root) => {
  const file = join(root, "src", "contact", "index.njk");
  writeFileSync(file, readFileSync(file, "utf8").replace(/<form action="\/contact\/" method="get">[\s\S]*?<\/form>/, FORM));
};
const ids = (status) => status.map((t) => t.id);

test("task ids are unique and every task names a known role", () => {
  assert.equal(new Set(TASKS.map((t) => t.id)).size, TASKS.length);
  for (const t of TASKS) assert.ok(["developer", "content editor"].includes(t.who), t.id);
});

test("siteFacts finds Netlify forms in the source, and ignores other forms", () => {
  const root = copyDemo("tasks-facts");
  assert.equal(siteFacts(root).netlifyForms, false, "the demo's GET search form isn't a Netlify form");
  const file = join(root, "src", "index.njk");
  for (const [markup, expected] of [
    ['<form data-netlify="false" name="x">', false],
    ['<form action="https://x.netlify.app/" method="POST">', false],
    ['<form name="x" netlify>', true],
    ["<form\n  name=\"x\"\n  data-netlify=\"true\">", true],
  ]) {
    writeFileSync(file, `---\ntitle: T\n---\n${markup}</form>`);
    assert.equal(siteFacts(root).netlifyForms, expected, markup);
  }
});

test("sync records every applicable task once, keeps ticks and notes, and --check catches a new one", async () => {
  const root = copyDemo("tasks-sync");
  const { config } = await loadConfig(root);
  syncFiles(root, config);
  assert.deepEqual(ids(setupStatus(root)), ["branch-protection"]);
  assert.deepEqual(syncFiles(root, config, { check: true }), []);

  // Someone ticks branch protection with a note after the id comment.
  const siteFile = join(root, "SITE.md");
  writeFileSync(siteFile, readFileSync(siteFile, "utf8").replace("- [ ] Developer: On GitHub", "- [x] Developer: On GitHub").replace("<!-- site-kit:branch-protection -->", "<!-- site-kit:branch-protection --> done 2026-12-08"));

  addNetlifyForm(root);
  assert.deepEqual(syncFiles(root, config, { check: true }), [{ path: "SITE.md", action: "update" }]);
  syncFiles(root, config);
  const siteMd = readFileSync(siteFile, "utf8");
  assert.match(siteMd, /^- \[x\] Developer: On GitHub.*<!-- site-kit:branch-protection --> done 2026-12-08$/m);
  assert.match(siteMd, /^- \[ \] Developer: In Netlify, open Forms and choose Enable form detection.*<!-- site-kit:netlify-forms-detection -->$/m);
  assert.match(siteMd, /^- \[ \] Content editor: Ask the client to click the confirmation email.*<!-- site-kit:netlify-forms-confirm -->$/m);
  assert.equal(siteMd.match(/site-kit:branch-protection/g).length, 1);
  assert.deepEqual(syncFiles(root, config, { check: true }), []);

  const status = setupStatus(root);
  assert.deepEqual(ids(status), ["branch-protection", "netlify-forms-detection", "netlify-forms-test", "netlify-forms-notifications", "netlify-forms-confirm"]);
  assert.deepEqual(status.filter((t) => t.done).map((t) => t.id), ["branch-protection"]);
  const open = describeOpen(status);
  assert.equal(open.length, 4);
  assert.match(open[0], /^Developer: In Netlify/);
  assert.match(open.at(-1), /^Content editor: /);
});

test("withSetupTasks adds the section before Decisions when SITE.md has none, and never removes lines", () => {
  const root = copyDemo("tasks-section");
  const out = withSetupTasks("# Notes\n\n## Decisions\n\n- 2026-11-01: A.\n", root);
  assert.match(out, /^# Notes\n\n## Setup tasks\n\nSteps outside this repository\..*\n\n- \[ \] Developer: .*<!-- site-kit:branch-protection -->\n\n## Decisions\n/s);
  const stale = "## Setup tasks\n\n- [ ] Developer: Old step. <!-- site-kit:retired-task -->\n";
  assert.match(withSetupTasks(stale, root), /site-kit:retired-task/);
  assert.equal(recordedTasks(stale).get("retired-task").done, false);
});

test("tasks command lists open tasks, and its hook output briefs Claude", async () => {
  const root = copyDemo("tasks-command");
  const { config } = await loadConfig(root);
  addNetlifyForm(root);
  assert.match(runTasks({ root }).output, /Run `npx --no site-kit sync` to add the missing ones/);
  syncFiles(root, config);
  const plain = runTasks({ root }).output;
  assert.match(plain, /^Open setup tasks/);
  assert.doesNotMatch(plain, /not yet in SITE\.md/);

  const hook = JSON.parse(runTasks({ root, hook: true }).output);
  assert.equal(hook.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(hook.hookSpecificOutput.additionalContext, /5 open setup tasks/);
  assert.match(hook.hookSpecificOutput.additionalContext, /naming who has to do each one/);
  assert.match(hook.hookSpecificOutput.additionalContext, /never tick one yourself/);

  const siteFile = join(root, "SITE.md");
  writeFileSync(siteFile, readFileSync(siteFile, "utf8").replaceAll("- [ ]", "- [x]"));
  assert.equal(runTasks({ root, hook: true }).output, "");
  assert.match(runTasks({ root }).output, /No open setup tasks \(5 done\)/);
  assert.equal(claudeBriefing([]), "");
});

test("the tasks hook never blocks a session, even in a folder that isn't a site", () => {
  assert.deepEqual(runTasks({ root: join(copyDemo("tasks-nosite"), "no-such-folder"), hook: true }).code, 0);
});

test("the Stop hook tells Claude when a passing change adds setup tasks nobody has recorded", async () => {
  const root = copyDemo("tasks-hook");
  const { config } = await loadConfig(root);
  syncFiles(root, config);
  const git = (...args) => execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=T", ...args], { cwd: root });
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "init");
  addNetlifyForm(root);
  const r = await runHook({ root, stdin: "{}" });
  assert.equal(r.code, 2, r.message);
  assert.match(r.message, /needs setup outside the repository/);
  assert.match(r.message, /- Developer: In Netlify, open Forms and choose Enable form detection/);
  assert.match(r.message, /Run `npx --no site-kit sync`/);
  syncFiles(root, config);
  assert.equal((await runHook({ root, stdin: "{}" })).code, 0, "once recorded, Claude can stop");
});
