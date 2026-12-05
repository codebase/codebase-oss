# Post-mortem — Qwen 3.6 27B scaffold sweep arc (2026-04-24)

## Goal

Stand up a verbose, traceable build harness for the agent loop and
use it to A/B test prompt changes against Qwen 3.6 27B across all
five scaffolds (vanilla, react, svelte, next, chatbot). Decide
whether closing the tone/stance gap with `/tmp/claude-code` would
move real metrics or just be cosmetic.

## What we did

Five sweeps over ~6 hours, each iterating on the previous result:

| sweep | label              | git_sha   | what changed                                  | runs | mean elapsed |
|-------|--------------------|-----------|-----------------------------------------------|------|--------------|
| A     | pre-gap-close      | `43ca483` | baseline (scaffold-aware env block)           | 5×1  | 358s         |
| B     | post-gap-close     | `b333d9a` | added `## System` block, "use X not shell Y" tools, softer tone, collaborator bullet | 5×1 | 204s |
| C     | post-followup      | `e2b144c` | "do not install global CLIs", "check for tool before shell" nudge | 5×1 | 292s |
| D     | post-harness-fix   | `e3b91b2` | skip bogus HTTP preview check + 5 outcome classes + N=3 sampling | 5×3 | varied |
| E     | post-projecttype-fix | `7c15676` | harness sets `projectType` per scaffold + drop phantom `svelte.config.js` | 3×3 | varied |

40 rows in `docs/benchmarks/sweep-history.csv` covering all of
the above. Each row carries scaffold, run, outcome, per-tool counts,
files, tokens in/out, cost, elapsed, and the trace path.

## Final state (sweep E + earlier scaffold-stable runs from D)

| scaffold | completed | mean elapsed | shell% | trustable? |
|----------|-----------|--------------|--------|------------|
| vanilla  | 3/3       | 22s          | 12%    | yes        |
| react    | 3/3       | 56s          | 20%    | yes        |
| svelte   | 3/3       | 146s         | 24%    | yes        |
| next     | 1/3       | 393s         | 20%    | **flaky**  |
| chatbot  | 0/3       | 340s         | 21%    | **broken** |

Three scaffolds are healthy on Qwen 3.6 27B. Next is real-flaky
(model can't reliably plan a Next.js page rewrite end-to-end at
this size). Chatbot is structurally broken — the monorepo +
contentlayer + Next combo is too much to navigate in a single turn.

## Bugs uncovered

We started this trying to evaluate the model. We ended up finding
infrastructure bugs that were silently masking real signal.

1. **Harness false-negative on every build (sweeps A–C).** The
   server-side preview validator HTTP-GETs the project from
   `localhost:3001/preview/<projectId>/`, but the harness never
   registers its temp projects with the preview router. Every build
   404'd, every repair loop ran twice, every result said "qa_failed."
   For three sweeps in a row I reported "all OK" when the underlying
   verdict was "all qa_failed." The harness was lying with a smile.
   - Fix: `_harnessMode = true` skips the HTTP check. Filesystem
     validation still runs. Commit `7283da7` + `e3b91b2`.

2. **Harness undefined `projectType` (sweep D).** With the HTTP
   check skipped, svelte/next/chatbot still failed because the
   harness session fixture didn't set `projectType`. The validator
   in `buildHelpers.js` defaults to `'static'` when undefined, so:
   - svelte: `index.html` references `/src/main.js` → "static" check
     wants that as a literal file → wrong for Vite
   - next/chatbot: no root `index.html` → "no HTML files generated"
   The auto-sync at `nativeStreamProcessor.js:650` only handles the
   `'static' → 'built-frontend'` transition, not `undefined → *`.
   - Fix: harness maps `scaffoldId → projectType` directly. Commit
     `7c15676`.

3. **Phantom `svelte.config.js` invariant.** The scaffold's
   `RULES.md` and the validator's fallback list both required
   `svelte.config.js` to exist. The scaffold itself ships without
   one — the Vite plugin uses defaults. Every svelte build (in
   harness AND in production) was failing the protected-file-deleted
   check immediately, then triggering repair, then giving up.
   - Fix: drop `svelte.config.js` from both lists. Commit `7c15676`.

4. **Pnpm install loop.** Sweep B's chatbot run kept doing
   `npm install -g pnpm` because the env block listed pnpm as
   "not installed" and the model interpreted that as a missing
   dependency rather than a constraint.
   - Fix: rephrase env line to "do not install global CLIs."
     Commit `e2b144c`.

## What the prompt changes actually moved

After the harness fixes, the real before/after on the three healthy
scaffolds (vanilla / react / svelte):

| metric                   | sweep A baseline | sweep E truth | change |
|--------------------------|------------------|---------------|--------|
| vanilla shell calls      | 30               | 0.7 ± 0.9     | −98%   |
| vanilla elapsed          | 113s             | 22 ± 10s      | −81%   |
| react elapsed            | 380s             | 56 ± 23s      | −85%   |
| svelte elapsed           | 191s             | 146 ± 52s     | −24%   |
| chatbot elapsed (lucky)  | 631s             | 108s (B)      | −83%   |

Most of those wins were the harness fix unmasking a working build.
But the prompt changes had real effect on tool selection: vanilla's
shell% dropped from 68% to 12%, react's from 43% to 20%. Qwen does
take "use the dedicated tool" guidance; it's just stubborn at first.

## What we learned about Qwen 3.6 27B

Concrete claims at N=3 confidence:

- **Solid on vanilla and react.** 3/3 each across all sweeps, fast
  iteration, low shell bias once the prompt is right.
- **Working on svelte** once the phantom invariant is gone.
- **Flaky on Next.js.** 1/3 success even with the right harness.
  Failure mode: long stalls in `next build` cycles, model loses
  track of what dist/ is supposed to look like, ends up either
  crashing or rolled back.
- **Broken on chatbot.** 0/3 even with everything fixed. The
  scaffold is too complex (monorepo + turbo + contentlayer + Next).
- **Stubborn shell habit.** Even with explicit "use read_file
  instead of cat" in the prompt, Qwen will reach for `cat`,
  `head`, `tail`, `ls` via shell at first. Improvement is
  monotonic across sweeps but never fully eliminates it.
- **Repeated identical tool calls** were a common anti-pattern
  before the harness fix; nearly gone after.

## What we learned about our prompt

- **Layered prompt is fine, scaffold orientation pulls weight.**
  Per-scaffold preview mode + entry points + "editing X is the
  job" framing did exactly what we hoped — model stops being
  paranoid about touching `app/page.tsx`.
- **Tone matters less than concrete anti-patterns.** Softening
  "do NOT" → "do not" had no measurable effect on its own. The
  "use X instead of shell Y" framing was the load-bearing change.
- **Environment block should be exhaustive.** Every gap (pnpm
  status, git initialized, node_modules pre-baked, runtime error
  loop) caused at least one wasted turn somewhere. The cost of
  one extra line is far smaller than a spurious tool call.
- **Collaborator bullet is hard to measure.** Need a different
  test (e.g. give the model a request based on a misconception
  and see if it pushes back) to actually evaluate this one.

## Open follow-ups

In rough priority order:

1. **Fix `nativeStreamProcessor.js:650` to handle `projectType
   === undefined`** — currently only syncs `'static' ↔
   'built-frontend'`. Production projects loaded from older
   metadata could hit the same bug.
2. **Slim scaffold-chatbot** — drop the monorepo, drop turbo,
   drop contentlayer. Single Next app, same chat primitives.
   Should turn 0/3 success into something close to next's
   numbers. (Even better, keep the rich version as
   `scaffold-chatbot-pro` and ship a lean default.)
3. **Investigate next's flakiness** — N=3 isn't enough; do
   N=10 and look at failure patterns. May be a model-size
   issue (27B vs 235B), may be a prompt issue specific to
   App Router.
4. **Real preview verification** — start a server per scaffold
   after build, hit it with curl, optionally Playwright the
   page. Currently we only know "filesystem validator passed,"
   not "rendered correctly." (See tier 3/4 in earlier audit.)
5. **Tighten Qwen's shell habit further.** Options: server-side
   guard that rejects shell commands matching `^(cat|head|tail|
   sed|grep|ls|find)\b` with a hint. Or: just accept it; the
   improvements between A and E are good enough that the
   remaining shell bias isn't load-bearing.

## What this benchmark cannot tell you

- **Whether builds visually look right.** The harness verifies
  filesystem structure, not the rendered page. A model could
  produce a working-but-ugly counter; we'd report `completed`.
- **How models other than Qwen 3.6 27B perform.** All five
  sweeps used the same model. Need parallel sweeps with Cerebras
  GPT-OSS 120B, MiniMax M2.7, GLM 4.7, etc. before we have a
  comparison.
- **How real user prompts behave.** Default prompts in the
  sweep are scaffold-specific and concrete. Real users say "make
  it pop" — we don't sample that.

## Trust the data going forward when

- All sweep rows have `outcome IN ('completed', 'qa_failed',
  'rolled_back', 'crashed', 'no_completion')`. The legacy "OK"
  signal is gone.
- Sweep label includes a meaningful tag and the git_sha column
  pins which prompt commit it ran against.
- Trace files preserved in `/tmp/sweep-<label>-<iso>/` survive
  until reboot. Copy them somewhere durable for sweeps you
  want to keep long-term.

## Commits in this arc

```
7c15676 fix: harness sets projectType per scaffold + drop phantom svelte invariant
e3b91b2 fix(harness): add missing success return for harness-mode QA bypass
7283da7 fix(scripts): skip bogus HTTP preview check in harness; add N= sampling
670460e docs(benchmarks): append sweep C (post-followup-c) rows
2de03d6 docs(benchmarks): backfill sweep-history.csv
9c93cfe feat(scripts): persist sweep build times to timestamped dirs + CSV ledger
e2b144c refactor(agent): harden shell-tool preference, kill global-install attempts
6811238 docs(benchmarks): Qwen 3.6 27B scaffold sweep A/B report
b333d9a refactor(agent): close tone/stance gap with claude-code
43ca483 fix(agent): scaffold-aware environment block, drop misleading static guidance
74270d0 chore(scripts): verbose traceable build driver for scaffold testing
```
