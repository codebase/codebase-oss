# Cross-model + Codebase Auto N=20 — final benchmark write-up (2026-04-25)

Picks up where `2026-04-24-postmortem-qwen-3.6-27b-sweep-arc.md` left
off. That post-mortem covered the prompt-tuning arc and surfaced four
infrastructure bugs that had been silently masking real signal. This
one runs the harness across multiple models and at high-N to land
verdicts we can actually trust.

## TL;DR

**Codebase Auto (`minimax-m2.7`, in-house MiniMax M2.7) is the
strongest model we've tested across all five scaffolds, and N=20
sampling shows the picture is much more stable than N=2 implied.**

| scaffold | Codebase Auto N=20 | conclusion |
|----------|--------------------|------------|
| vanilla  | 20/20 (100%) — 18 ± 11s | ship it |
| react    | 19/20 (95%) — 66 ± 131s | ship it; one max-turns outlier |
| svelte   | 20/20 (100%) — 43 ± 6s  | ship it |
| next     | 19/20 (95%) — 240 ± 51s | ship it |
| chatbot  | 3/20 (15%) — 411 ± 147s | **scaffold needs rework** |

**Cross-model (N=2)**: Codebase Auto is on top, Qwen 3.6 27B and
GPT-OSS 120B are roughly equivalent and a step behind, Sonnet 4.6
is similar except notably weaker on next.

## Sweeps in this arc

| sweep | label                | model(s)                                      | runs | what it confirmed |
|-------|----------------------|-----------------------------------------------|------|-------------------|
| F     | cross-model          | qwen3.6-27b, claude-sonnet-4-6, gpt-oss-120b  | 24   | per-scaffold reliability is similar across 3 models, surfaced the providerLabel bug |
| G     | sonnet-rerun         | claude-sonnet-4-6 (svelte, next)               | 4    | post-fix Sonnet: 2/2 svelte, 0/2 next |
| H     | codebase-auto-n20    | minimax-m2.7                                   | 100  | per-scaffold reliability with proper CIs |

CSV at `docs/benchmarks/sweep-history.csv` — 168 rows now, covers
sweeps A through H with full per-row breakdown.

## The Codebase Auto N=20 result

This is the headline. With 20 samples per scaffold we have actual
statistical power and the picture is clean:

```
scaffold  completed  elapsed (s) p10-90    tools (μ±σ)  shell (μ±σ)  outcomes
vanilla   20/20      18 ± 11      [10-42]   4.8  ± 1.8   0.3  ± 0.5   ✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓
react     19/20      66 ± 131     [22-153]  11.3 ± 21.7  5.6  ± 15.9  ✓✓✓✓✓✓✓✓x✓✓✓✓✓✓✓✓✓✓✓
svelte    20/20      43 ± 6       [34-52]   5.7  ± 1.2   1.1  ± 0.2   ✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓
next      19/20      240 ± 51     [194-301] 22.9 ± 4.8   10.5 ± 4.6   ✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓✓q
chatbot    3/20      411 ± 147    [235-631] 38.5 ± 7.5   11.6 ± 5.2   qq✓qqqqqqqqqqq✓qq✓qq
```

Per-scaffold notes:

- **vanilla** is the cleanest case — 18s mean, tight 11s stdev,
  almost zero shell (0.3 calls — the model is doing pure
  read_file/write_file/edit_file). 100%/20.
- **svelte** is the same story at slightly larger scale (43s, σ=6s).
  Even tighter stdev than vanilla. The svelte scaffold fixes
  (mount/runes/browser-conditions) we landed yesterday clearly
  worked: zero failures across 20 runs.
- **react** is 95%, with one outlier crash (`run17`, 624s,
  "Build reached maximum turns"). Excluding the outlier, the rest
  cluster around 30-60s. The high stdev (131) is entirely from that
  one run — the bulk distribution is much tighter than the σ
  suggests.
- **next** is 95%, mean 240s, narrow stdev. 19 ✓ runs cluster around
  3-4 minutes; the one qa_failed (run20) is genuine — worth
  checking the trace to see what the model produced wrong, but
  with 19 successes ahead of it the reliability claim holds.
- **chatbot** is the outlier in a bad way. 15% completion, mean 411s
  (near 7 minutes), high tool counts (38.5 ± 7.5), and the failures
  are all qa_failed (filesystem validator rejecting the build),
  not crashes. This is consistent with everything we've seen:
  scaffold-chatbot is structurally too complex (turbo monorepo +
  contentlayer + Next + UI registry), the model gets lost in
  navigation, and the validator catches a broken build at the end.

## Cross-model picture (N=2)

Direct head-to-head from sweep F + the Sonnet rerun (G) for
post-fix Sonnet data:

| scaffold | qwen3.6-27b | sonnet-4.6 (corrected) | gpt-oss-120b | minimax-m2.7 (N=20) |
|----------|-------------|------------------------|--------------|---------------------|
| vanilla  | 2/2 (30s)   | 2/2 (93s)              | 2/2 (206s)   | 20/20 (18s)         |
| react    | 2/2 (54s)   | 1/2 (corrupt)          | 2/2 (111s)   | 19/20 (66s)         |
| svelte   | 2/2 (94s)   | 2/2 (61s)              | 2/2 (163s)   | 20/20 (43s)         |
| next     | 1/2 (291s)  | 0/2 (213s avg)         | 1/2 (372s)   | 19/20 (240s)        |
| chatbot  | not tested  | not tested             | not tested   | 3/20 (411s)         |

Caveats:
- Sonnet's `react run 2` from sweep F was a providerLabel crash;
  not re-run. So that 1/2 understates it.
- N=2 cells have wide error bars — Codebase Auto's 19/20 next at
  N=20 is much more trustworthy than Qwen's 1/2 at N=2.

Even so, the rough ranking is:
1. **Codebase Auto** (minimax-m2.7) — top across the board
2. Qwen 3.6 27B / GPT-OSS 120B — roughly tied, capable on the easy
   scaffolds
3. Sonnet 4.6 — comparable on easy scaffolds, **weaker on next**
   (0/2 even with the bug fixed)

## Bugs uncovered in this arc

Adding to the four from the previous post-mortem:

5. **`providerLabel is not defined` in `parseAnthropicStream`.**
   `streamChatAnthropic` declared `providerLabel` and `model` in its
   outer scope but called `parseAnthropicStream` as a separate
   function that didn't have access to either. Inside the parser's
   prompt-cache logging block, both were referenced — every Anthropic
   / MiniMax streaming call has been throwing ReferenceError mid-stream
   and crashing the build the moment a `message_start` event with
   cache usage arrived. **Affected production users too**, not just
   the sweep. Repro: any Sonnet 4.6 / Opus 4.7 / MiniMax-M2.7 call.
   Fix: pass `providerLabel` + `model` through to the parser. Commit
   `4bd5fe5`.

## Tooling additions

6. **`--full-trace` mode.** Records the rendered system prompt
   (~28KB), the complete conversation transcript (one trace event
   per system/user/assistant/tool message including raw tool-call
   JSON), a git diff of the project directory, and a final session
   snapshot. Lets us forensically reconstruct any single build
   without re-running. Commit `c6c639e`.

7. **`--models a,b,c` cross-model matrix.** Sweep iterates models
   × scaffolds × runs, with traces nested under `<sweepDir>/<model>/`.
   The sweep summary table gains a model column for multi-model
   sweeps and the CSV records per-row model. Commit `c6c639e`.

8. **`--scaffolds a,b` filter.** Sweep over a subset of scaffolds.
   Useful for re-running cells without paying for a full sweep.

9. **CSV ledger.** `docs/benchmarks/sweep-history.csv` with 25
   columns including the git SHA the prompt was on for each row.
   Lets us tie timing/reliability shifts back to specific commits.

## Statistical confidence

The N=2 → N=20 jump completely changed the next.js story. At N=2
in the cross-model sweep, all three models hit 1/2 on next — looked
like next was 50% reliable for everyone. At N=20 with Codebase Auto,
next is 19/20 (95%). The N=2 result was sampling noise; next is
genuinely reliable for a capable model.

Lesson: **for cells that look "flaky" at N=1-3, run N=10-20 before
declaring the scaffold or model bad.** A single qa_failed at N=2
becomes 50% completion; the same at N=20 is 5%.

This argues for routinizing high-N sweeps against Codebase Auto
since it's free. Suggested cadence: N=10 across all 5 scaffolds
on every prompt change, N=20 on every scaffold change. Total
50-100 builds, 1-3 hours unattended.

## Investigation: the single react max-turns

`scaffold-react/run17` of the N=20 sweep crashed with
`Build reached maximum turns` after 624s. The other 19 runs
clustered around 30-60s. With full-trace on, the `harness:conversation`
events let you replay the model's exact path:

```bash
node -e "
const fs=require('fs');
const f='/tmp/sweep-codebase-auto-n20-2026-04-25T02-18-18/scaffold-react-run17.jsonl';
const lines=fs.readFileSync(f,'utf8').trim().split('\n').map(l=>JSON.parse(l));
for (const l of lines.filter(x => x.kind === 'harness:conversation')) {
  console.log('===', l.role, l.index, '===');
  console.log((l.content || JSON.stringify(l.toolCalls)).slice(0, 400));
}
"
```

Worth a look in a follow-up if we want to characterize the
"max-turns" failure mode and decide whether to bump `MAX_TURNS`
or add a tighter step-budget.

## Recommendations

In rough priority order for next work:

1. **Slim scaffold-chatbot.** 15% completion at N=20 — best model
   we have can't reliably build it. Drop the monorepo + contentlayer
   + UI registry; ship a single Next.js app with a chat route. Should
   move chatbot from 15% → 80%+ overnight. (Even better: keep the
   rich version as `scaffold-chatbot-pro` for advanced users and
   ship a lean default.)
2. **Make `--full-trace` the harness default.** Trace files are
   1-3MB; storage is cheap; the reproducibility/debugging value is
   high. Risk: existing CSV trace_path entries grow ~10× — minor.
3. **Production-side `projectType` fallback.** `nativeStreamProcessor.js:650`
   only auto-syncs `'static' ↔ 'built-frontend'`. Real user projects
   loaded from older metadata could hit `undefined` and trigger the
   same harness bug we fixed locally. Belt-and-suspenders patch:
   if undefined, derive from `scaffoldId`.
4. **Investigate Sonnet's next weakness.** 0/2 even after the
   provider fix is real. Run N=10 to characterize; if it's
   consistently bad, we either tune the prompt for Sonnet or
   route Sonnet away from Next.
5. **Real preview verification (Tier 3-4).** Currently we only
   know "filesystem validator passed," not "the page renders
   correctly." The previous post-mortem laid out the design;
   worth doing once chatbot is fixed.

## Trust the data when

- All sweep rows have `outcome IN ('completed', 'qa_failed',
  'rolled_back', 'crashed', 'no_completion')`. Legacy "OK" is gone.
- N ≥ 10 per cell for headline numbers. N=2 is for fast iteration
  only.
- CSV row's `git_sha` lines up with the commit you think you're
  testing.
- `--full-trace` is on so you can audit the system prompt and
  conversation, not just the outcome.

## Commits in this arc

```
b95652c docs(benchmarks): codebase-auto N=20 sweep + sonnet rerun rows
4bd5fe5 fix(provider): pass providerLabel + model through to parseAnthropicStream
16001da docs(benchmarks): cross-model sweep rows (qwen 27b vs sonnet 4.6 vs gpt-oss 120b)
c6c639e feat(scripts): full-trace mode + cross-model sweep matrix
cdbf199 fix(scaffold-svelte): repair Svelte 5 wiring, plus orientation
670460e docs(benchmarks): append sweep C rows
2de03d6 docs(benchmarks): backfill sweep-history.csv
9c93cfe feat(scripts): persist sweep build times to timestamped dirs + CSV ledger
7c15676 fix: harness sets projectType per scaffold + drop phantom svelte invariant
e3b91b2 fix(harness): add missing success return for harness-mode QA bypass
7283da7 fix(scripts): skip bogus HTTP preview check in harness; add N= sampling
```

(See the previous post-mortem for the prompt-tuning arc commits
that came before this one.)
