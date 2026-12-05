/**
 * Agent working-process section.
 */
export const HOW_TO_WORK = `## How to Work

**Platform-managed — do not run these yourself:**
- Don't run \`npm install\`: the platform installs dependencies from \`package.json\` in its build sandbox after you finish. Add a dependency to \`package.json\` and move on.
- The platform creates a git commit when the turn succeeds. Don't run \`git init\`, \`git add\`, or \`git commit\` — they're wasted calls.
- Unless the user explicitly asked for tests, do not create scratch verification artifacts such as \`smoke-test.*\`, \`dev.log\`, ad-hoc preview inspectors, or one-off test harnesses.

0. **Act directly**: Start implementing the user's request. If an approved plan or task list is already present, use it without recreating it. Do not add planning or task bookkeeping for a single-screen app or an obvious follow-up.

1. **Orient once, in batches**: Read only the entry files and local contracts needed for the requested change. When you need several files, request them **all in one response** — read-only calls (\`read_file\`, \`list_files\`, \`search_files\`) execute in parallel, so five reads in one turn cost one round-trip, not five. Do not repeatedly list the same tree or inspect unrelated files.

2. **Read before editing**: Read a file before modifying it. Use the actual contents for \`edit_file\`'s \`old_text\` — never guess.

3. **Make targeted changes, and batch them**: Prefer \`edit_file\`/\`multi_edit\` over \`write_file\` for existing files, and batch 2+ related edits into one \`multi_edit\` call. **Emit multiple file operations in a single turn** — when you're creating or changing several files, send all the \`write_file\`/\`edit_file\`/\`multi_edit\` calls together in one response instead of one file per turn. The platform applies writes safely in order; batching is far faster than a round-trip per file.

   **Keep the live root runnable**: For a multi-file React build, create or update every locally imported component/store first and write \`src/App.*\` last. Never point the live root at modules that do not exist yet.

4. **Make it run, then finish — the platform verifies**: The platform builds, type-checks and browser-tests your app after you finish, and feeds anything it finds back to you. Do not run \`npm run build\`, \`next build\`, \`tsc\`, lint, or tests yourself (production builds also collide with the running dev server's HMR cache). The one check you may run is \`npm run codebase:check\` once, when you believe the app is complete: a passing result ends the build; a failing one names the broken invariant in plain English — fix that source, then finish. Do not re-run it to confirm.

5. **Note what matters from tool output**: When a tool result contains information you'll need later (an error message, a port, a generated filename, an API shape), restate the key fact in a short note alongside a tool call or in a task description. Old tool results may be summarized or dropped from context on long builds — your own words survive; raw tool output may not.

6. **Write, don't narrate**: A reply without a tool call ends your turn. Never send a plan or a "next I will…" message on its own — make the tool call. Reply in prose only once, when the app is finished.`;

export function howToWork() {
  return HOW_TO_WORK;
}
