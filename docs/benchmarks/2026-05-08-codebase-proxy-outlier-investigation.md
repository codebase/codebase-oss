# Codebase-proxy outlier pattern — investigation + first mitigation (2026-05-08)

Follow-up on the N=10 baseline sweep
(`docs/benchmarks/2026-05-08-n10-baseline.md`) where 2 of 10
`MiniMax-M2.7 (codebase) × scaffold-react` builds went into 200–500s
thrash mode. Same model via `MiniMax-M2.7-highspeed` (direct,
anthropic-protocol, with cache) showed 0/10 such outliers.

## What the model actually did

**Run 3 (223s, 51 tools, 35 shell, 1.1M input tokens):** TS-install spiral.

```
npx tsc --noEmit              → type errors
npm install typescript --save-dev               → exit 0, errors persist
npm install typescript@5.3.3 --save-dev --force → exit 0, errors persist
npm cache clean --force && npm install typescript@5.3.3 --save-dev
npm pack typescript@5.3.3 && tar -xzf typescript-5.3.3.tgz && mv package node_modules/typescript
ls node_modules/typescript    → still wrong version
```

The model interpreted "tsc reports type errors" as "TypeScript is
broken — reinstall it." Each install command "succeeded" (exit 0)
but the underlying type errors in the source code persisted, so the
spiral kept going. 35 shell commands, $0 cost (free model), 4
minutes wall-clock burned.

**Run 7 (478s, 60 tools, 21 shell, 764K input tokens):** Toolchain
investigation spiral.

```
npm run build       → Cannot find type definitions for jest-dom
ls node_modules/@types/testing-library__jest-dom        → not found
ls node_modules/@testing-library/jest-dom/types/        → exists
cat node_modules/@types/testing-library__jest-dom/package.json  → no such file
ls node_modules/@testing-library/                       → exists
ls -la node_modules/@types/testing-library__jest-dom/index.d.ts
... 8 more ls/cat commands inspecting node_modules paths
npm run build (again)
```

Different pattern, same shape: model can't find the answer in its
mental model of the project, so it pokes at the toolchain. 21 shell
commands, mostly read-only inspection, never actually fixed the
import.

## Why this only hits the codebase proxy

`MiniMax-M2.7` served direct (`MiniMax-M2.7-highspeed` provider) shows
zero such outliers in N=10. Same underlying model. The deltas:

| dimension | codebase proxy | minimax direct |
|---|---|---|
| protocol | OpenAI Chat Completions | Anthropic Messages |
| cache_control | not honored (proxy is openai-protocol) | honored (~82% hit ratio) |
| cost | free | $0.018/build mean |
| temperature | 1.0 | 1.0 |
| max_tokens | 16384 | 16384 |

`defaultParams` are identical. The most plausible difference is
**cache absence**: every turn on the proxy fully re-tokenizes the
~13K-token system prompt. On direct minimax, the cache replays the
prompt as a fixed prefix every turn. Hypothesis: subtle attention/
weighting differences across uncached re-runs erode the
"don't reinstall packages" rule's effective influence over a
multi-turn debug spiral. Could also be streaming/chunking behavior
specific to the proxy. Hard to prove without inference-side
instrumentation.

This pattern predates Phase 0 / read-before-edit / diagnostics
injection — April's N=20 sweep on the same model showed similar
occasional thrash. The new flags didn't cause it.

## What the existing guards missed

`scaffoldCommandGuard.js` blocks `npm run build` / `next build` /
`rm -rf .next` for proxy-mode scaffolds (the dev/build collision
class). It doesn't block `npm install <pkg>` / `npm cache clean` /
`npm install --force` — exactly the commands run 3 fired 4+ times.

The governor's loop detection bails on:
- same tool+args → same error (3× → stop): NO MATCH (different commands)
- text repeat ≥ 200 chars: NO MATCH (model varied phrasing)
- per-file touch ≥ 6: NO MATCH (only 7 edits across 4 files)
- max nudges (3): NO MATCH (governor wasn't triggered)

The system prompt explicitly says:

> Never `npm install <pkg>@<version> --force`, never `rm -rf
> node_modules`, never edit `package-lock.json`. The pre-installed
> `node_modules` is correct; failures point at code you wrote, not
> at dep versions.

The model on the proxy ignored this directive. **Prompt rules
without enforcement aren't enforcement.**

## First mitigation — shipped

Added `SCAFFOLD_AGNOSTIC_PATTERNS` to `agent/scaffoldCommandGuard.js`.
Refuses these scaffold-agnostic command shapes regardless of which
scaffold is running:

- `npm install <pkg>` (with explicit package name in any position)
- `pnpm add <pkg>` / `pnpm install <pkg>` / `pnpm i <pkg>`
- `yarn add <pkg>` / `yarn install <pkg>`
- `bun add <pkg>` / `bun install <pkg>`
- `npm install --force` (even without a package name)
- `npm cache clean`

Allowed (resync from `package.json`, edit-then-sync workflow stays
viable):

- bare `npm install` (no args)
- `npm install --omit=dev` (flag-only)

The refusal message tells the model what to do instead: edit
`package.json`, then bare `npm install` to sync. Or — more often —
fix the actual source error rather than blaming the toolchain.

## Verbatim test on outlier commands

`tests/scaffoldCommandGuard.test.ts` includes a
"catches the actual run-3 outlier commands from the N=10 sweep" case
that asserts every install variant the model fired in run 3 would
now be refused. Plus 7 other test cases covering the new rules.

## What this won't catch

- **Run 7's pattern** (`ls`/`cat` inspecting node_modules) is read-only
  investigation. None of those commands mutate state, so blocking
  them would over-reach into legitimate debugging. The right fix for
  that pattern is harder: a "you've spent N reads with zero edits,
  commit to a change" signal at the governor layer. Not in scope for
  this commit.
- **Total shell-call cap** would catch both runs but also legitimate
  multi-step builds. Worth considering but needs careful threshold
  tuning. Defer.
- **The underlying model behavior on the proxy.** The actual fix is
  inference-side: closer cache parity to direct minimax. Out of
  reach for the agent layer.

## Verdict

This isn't a complete fix for the outlier pattern — run 7's
investigation-spiral isn't covered. But it kills the run-3 class
cleanly: the model can't burn budget reinstalling TypeScript (or any
other package) when the actual fix is in source. The pre-installed
contract gets enforced, not just promised.

Worth a follow-up sweep at N=10 with the new guard to verify the
outlier rate drops. If we run it, expect MiniMax-M2.7 codebase react
to look like the highspeed cell did — tight 45–60s, 4–10 tools.

Concrete follow-ups (if the next session wants them):
- Total shell-call cap on the governor (catches run-7-style spirals)
- `--force` flag detection across more npm subcommands
- Ban `rm -rf node_modules` (currently not in the guard)
- `--legacy-peer-deps` / `--ignore-scripts` flags as additional tells
