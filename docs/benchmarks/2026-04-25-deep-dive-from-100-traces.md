# Deep dive — what 100 verbose Codebase Auto traces taught us

Companion to `2026-04-25-cross-model-and-codebase-auto-n20.md`. With
`--full-trace` on, every one of the 100 N=20 builds left ~1-3MB of
forensic data. Patterns surface fast when you actually look. Most of
the "model failures" we reported in the headline are infrastructure
or scaffold problems we can fix.

## Findings, ranked by impact

### 1. `validateBuild` has no `nextjs` branch — 17 of 17 chatbot failures + 1 of 1 next failure are this bug

`web/backend/agent/buildHelpers.js:208 — validateBuild()` has explicit
branches for `node-backend`, `built-frontend`, `fullstack` — and then
falls through to a "static" check that requires `*.html` files at the
project root (excluding `dist/`).

**Next.js doesn't have root HTML files.** The build output goes to
`.next/` (which the file scanner skips because of dotfile filter)
or sometimes `out/` (when `output: 'export'` is configured).

Cluster of all 17 chatbot failures:

```
40×  No HTML files generated — the project may not render
```

Same warning, every time. And it's the same story for the 1 next
failure (`run9`):

```
next-run9 qa_failed in 283s
  repair: No HTML files generated — the project may not render
  repair: No HTML files generated — the project may not render
```

Why does next pass 19/20 then? The 19 succeeders happened to have
`output: 'export'` static-export run in `npm run build`, producing
`out/index.html` and `out/404.html` which trigger the existence
check. The 1 that failed didn't.

Why does chatbot fail 17/20? Same reason but worse — the monorepo
`turbo` build either succeeds and produces `apps/www/out/*.html`
(passes), or fails (no html, qa_failed). 17 out of 20 it fails.

**Fix**: add a `nextjs` case to `validateBuild`. For Next, "valid"
means: `app/page.tsx` exists OR `app/layout.tsx` exists OR
`apps/*/app/page.tsx` exists (for monorepo). HTML output is not
required for proxy-mode previews because the live `next dev` serves
JSX directly.

**Impact**: chatbot's 15% completion rate would jump dramatically —
many of those "qa_failed" runs had perfectly fine code edits.

### 2. Chatbot's failures cluster around `cd apps/www && npm run build` — Turborepo workaround in the wrong place

Inspecting shell commands across the 3 successful vs 3 failed
chatbot runs:

```
SUCCEEDED (run4, run7, run11):
  npm run build 2>&1                     (root-level, Turbo handles workspace deps)
  npm run build 2>&1 | head -100
  ls apps/www/.next/server/app/*.html
  npm run build 2>&1                     (single retry)

FAILED (run1, run2, run3):
  cd apps/www && npm run build 2>&1      (BREAKS — bypasses Turbo)
  cd apps/www && npx tsc --noEmit 2>&1
  cd apps/www && npx tsx ...
  cd apps/www && npx next build 2>&1
```

The model is reasoning "the chat code is in `apps/www/`, so I should
build from there." But that bypasses Turborepo and the workspace
dependencies aren't built first, so `next build` errors out on
missing modules like `unist-builder` or workspace package outputs.

**Fix**: scaffold-chatbot's RULES.md or SCAFFOLD_ORIENTATION should
add a single line: *"Always run `npm run build` from the project
root — Turbo orchestrates the workspace package builds. Do not
`cd apps/www && npm run build`; that skips the workspace step and
the build will fail."*

**Impact**: this alone might lift chatbot from 15% to 60%+ before
the validator fix even lands.

### 3. React max-turns crash — model got stuck in a "swap dependency versions" rabbit hole

The single react failure (`run17`, 624s, "Build reached maximum
turns") had **74 shell calls** out of ~83 tool calls total. Last
8 calls:

```
shell: npm run test 2>&1
shell: cat node_modules/vite/package.json | grep version && cat node_modules/@vitejs/plugin-react/package.j
shell: npm install @vitejs/plugin-react@3.6.0 --save-dev --force 2>&1
shell: npm install @vitejs/plugin-react@3.5.0 --save-dev --force 2>&1
shell: npm install @vitejs/plugin-react@3.0.0 --save-dev --force 2>&1
shell: npm run test 2>&1
shell: rm -rf node_modules package-lock.json && npm install --include=dev --force 2>&1 | tail -15
shell: npm run test 2>&1
```

Classic anti-pattern: an initial `npm test` failed, model decided
the cause was a wrong package version, started swapping versions
trying to find one that works, eventually nuked node_modules and
reinstalled. Hit the 100-turn cap.

**Fix**: strengthen the system prompt with a concrete anti-pattern
warning. Currently we say "Match the project's existing conventions
... use dependencies already in the project before adding new ones."
Add: *"If a build or test fails, fix the source code, not the
package versions. Never run `npm install <pkg>@<version>` to chase
a working build, and never `rm -rf node_modules`. The pre-installed
node_modules is correct; if a script fails it's because of code you
wrote."*

**Impact**: should eliminate this specific failure mode. Hard to
project the rate (only 1 occurrence in 100 runs), but it cost
624s when it happened.

### 4. The `harness:git-diff` event is recording empty strings

```
keys in diff event: [ 'ts', 'kind', 'stat', 'full' ]
stat: ""
full first 500: (empty)
```

Every full-trace dump shows empty diffs. The current command is:

```js
git diff --stat HEAD~1..HEAD || git diff --stat || true
```

The build commits via the agent's auto-commit, so `git diff`
(working tree) returns empty. `HEAD~1..HEAD` should work but
maybe the build hasn't committed yet by the time the harness
snapshots, OR the project has a single commit (HEAD~1 doesn't
exist).

**Fix**: capture the actual diff against the scaffold's initial
commit instead. Either record the initial-commit SHA at session
start, or use `git diff $(git rev-list --max-parents=0 HEAD)..HEAD`
(diff against root commit).

**Impact**: forensic value — without the diff, we have to read
the full conversation to reconstruct what the model wrote.
With it, one event tells you exactly what changed.

### 5. SCAFFOLD_ORIENTATION's "First move" hint is working — 40% of builds follow it exactly

Cross-trace stats on the very first tool call:

```
40×  read_file: app/page.tsx       (scaffold-next + chatbot)
20×  read_file: src/App.svelte     (scaffold-svelte)
20×  read_file: index.html         (scaffold-vanilla)
20×  read_file: src/App.tsx        (scaffold-react)
```

That's 100% of builds opening with the file the orientation block
recommends. **Keep this pattern.** It's the cheapest signal to give
the model and it lands.

### 6. `read_file: DESIGN.md` is the most common 2nd action — 30 of 100

The model consistently reads `DESIGN.md` as its second move (when
present), suggesting the design doc IS being consumed and informing
later choices. This is a positive signal that the user-authored
context layer is doing its job — worth keeping prominent in the
scaffold.

## Specific fix plan

In priority order, with rough effort estimates:

1. **Add `nextjs` case to `validateBuild`** in `agent/buildHelpers.js`.
   ~10 lines. Should turn chatbot 3/20 into ~14/20 immediately and
   close the next 19/20 → 20/20. (~30 min)
2. **Add Turbo-build guidance to scaffold-chatbot orientation.**
   One-line addition to `SCAFFOLD_ORIENTATION['scaffold-chatbot']`
   in `agent/systemPrompt.js`. (~5 min)
3. **Add anti-pattern bullet about dependency-thrashing** to
   `## Scope & Quality` in BASE_INSTRUCTIONS. (~5 min)
4. **Fix `harness:git-diff` to compare against scaffold's initial
   commit.** Refactor the harness's snapshot block. (~15 min)
5. **Re-run chatbot N=20** with all four fixes applied to verify
   the projected lift. (~2 hr unattended)

## What we already do right

- Per-scaffold "First move:" hint — 100% landing rate
- DESIGN.md read as #2 action — design context is being consumed
- `--full-trace` capturing system prompt + conversation — letting
  us do this analysis without re-running anything
- N=20 sampling on Codebase Auto — turned "next is flaky" (1/2) into
  "next is reliable" (19/20)
- Outcome classification (completed / qa_failed / rolled_back /
  crashed / no_completion) — could not have separated harness bugs
  from model failures without it

## What we'd never see at N=2

The deep dive only worked because we had:
- 17 chatbot failures clustering on the SAME error → infrastructure bug
- 3 successful chatbot runs to compare against → root-of-build pattern
- 19 successful next runs vs 1 failure → static-export quirk
- 1 react max-turns out of 20 → distinct rabbit-hole pattern

At N=2 cross-model, all of these would have looked like model noise.
**N=20 plus full-trace is the minimum useful research configuration.**

## Trace inspection cheat-sheet

For any future deep dive, these one-liners pull what you need:

```bash
# Repair issues across a sweep
node -e "
const fs=require('fs');
const dir='/tmp/sweep-<label>';
const issues={};
for(const f of fs.readdirSync(dir)){
  if(!f.endsWith('.jsonl'))continue;
  const lines=fs.readFileSync(dir+'/'+f,'utf8').trim().split('\n').map(l=>JSON.parse(l));
  for(const l of lines.filter(x=>x.kind==='ws'&&x.type==='repair-started')){
    for(const i of l.payload?.issues||[]){
      const norm=i.replace(/\d+/g,'N');
      issues[norm]=(issues[norm]||0)+1;
    }
  }
}
Object.entries(issues).sort((a,b)=>b[1]-a[1]).forEach(([k,v])=>console.log(v,k.slice(0,200)));
"

# Conversation replay for a single run
node -e "
const fs=require('fs');
const f='/tmp/sweep-<label>/<scaffold>-runN.jsonl';
const lines=fs.readFileSync(f,'utf8').trim().split('\n').map(l=>JSON.parse(l));
for(const l of lines.filter(x=>x.kind==='harness:conversation')){
  console.log('===',l.role,l.index,'===');
  console.log((l.content||JSON.stringify(l.toolCalls)).slice(0,500));
}
"

# First-3-actions histogram across all builds in a sweep
# (see trace-inspect.mjs in scripts/, or paste from this doc)
```
