import { claudeBriefing, describeOpen, setupStatus } from "../setup/tasks.js";

// `site-kit tasks`: the open setup tasks. With --hook, the SessionStart hook's JSON for Claude Code.
// The hook must never stop a session from starting, so any error there is swallowed.
export function runTasks({ root, hook = false }) {
  if (hook) {
    try {
      const context = claudeBriefing(setupStatus(root));
      return { code: 0, output: context ? JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: context } }) : "" };
    } catch {
      return { code: 0, output: "" };
    }
  }
  const status = setupStatus(root);
  const open = describeOpen(status);
  if (!open.length) return { code: 0, output: `✔ No open setup tasks (${status.length} done).` };
  const unrecorded = status.some((t) => !t.done && !t.recorded);
  return { code: 0, output: [`Open setup tasks (SITE.md, "Setup tasks"):`, ...open.map((l) => `  - ${l}`), ...(unrecorded ? ["Run `npx --no site-kit sync` to add the missing ones to SITE.md."] : [])].join("\n") };
}
