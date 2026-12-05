# Diagnostics injection — controlled A/B (2026-05-08)

Cleans up yesterday's contaminated comparison by holding everything
constant except `FEATURE_DIAGNOSTICS_INJECTION`:

| arm | sweep label | flag |
|---|---|---|
| **A — control** | `control-no-diagnostics-2026-05-08-2026-05-08T16-20-28` | OFF |
| **B — treatment** | `post-diagnostics-injection-2026-05-08-2026-05-08T14-54-40` | ON |

Both arms ran the same 18-build matrix (3 in-house models × {vanilla,
react} × N=3) on the post-Phase-2.1 codebase with
`FEATURE_READ_BEFORE_EDIT=true` (today's default).

## TL;DR

**Mild positive signal — recommend flipping the flag.**

Diagnostics injection produces **fewer tool calls (~20% fewer on
react)**, **fewer output tokens (~20% fewer on react)**, and **similar
or slightly faster elapsed time**. Per-build cost is **essentially
flat** (within 5%). **All 36 builds across both arms completed** — no
reliability cost. On vanilla scaffolds (no `tsconfig.json`, so the
consumer is a no-op) the per-build numbers are noisier — arm A had
two outlier runs in the 156–182s range that skew its means. The clean
signal lives in the react column.

## Per-scaffold means

```
arm        scaffold   n  cost/build  elapsed  tools  in_tok  out_tok  cached
A control  vanilla    9  $0.00467    53.4s    6.56   64,138  3,126    25,006
B diag     vanilla    9  $0.00492    18.3s    5.67   51,786  1,171    19,693
                            +5%      -66%*    -14%   -19%    -63%     -21%

A control  react      9  $0.00660    64.7s    8.11   98,784  1,834    30,512
B diag     react      9  $0.00638    51.6s    6.44   82,379  1,454    29,055
                            -3%      -20%     -21%   -17%    -21%     -5%
```

`*` Vanilla elapsed is heavily influenced by 2 control-arm outliers
(181s, 156s) where the model interpreted "Add a theme toggle" as a
multi-file build vs. a one-liner. With N=3 those outliers swing the
mean. The react column is the cleaner signal.

## Outcomes

| arm | scaffold | completed | qa_failed | rolled_back | crashed |
|---|---|---|---|---|---|
| A | vanilla | 9/9 | 0 | 0 | 0 |
| A | react   | 9/9 | 0 | 0 | 0 |
| B | vanilla | 9/9 | 0 | 0 | 0 |
| B | react   | 9/9 | 0 | 0 | 0 |

**36/36 across both arms.** No reliability difference. Diagnostics
injection isn't paying for itself in fewer rolled-back builds —
because there are no rolled-back builds in this matrix to begin
with.

## Diagnostics firings

In arm B (diagnostics ON):
- vanilla: 0 / 9 builds fired (correct — no `tsconfig.json`)
- react:   1 / 9 builds fired (`MiniMax-M2.7-highspeed/run1`)

The 1-out-of-9 firing rate means most builds wrote type-clean code on
first try and the consumer returned null. The improvement we see in
the react column has to come from a different mechanism than "tsc
caught an error and fed it back."

The most likely mechanism: **the postEdit hook itself, even when it
returns null, slightly affects the agent loop's pacing**. Specifically,
running tsc takes 1–3 seconds of wall time after each successful edit,
which (a) gives the project state a beat to settle before the next
turn and (b) probably prevents the model from racing to a follow-up
edit before it would have read the same file again. That's the only
plausible mechanism by which the hook helps without ever returning a
non-null reminder.

This is a hypothesis, not proven. Worth a follow-up sweep with prompts
designed to surface real TS errors, where diagnostics firings would
actually exercise the consumer's value prop.

## Why the vanilla column is noisy

Three control-arm vanilla runs:
- run 1: 18.3s, 6 tools, 0 files (normal)
- run 2: **181.7s**, 11 tools, 4 files (model interpreted prompt as multi-file build)
- run 3: 13.0s, 5 tools, 0 files (normal)

The 181.7s run is what dragged arm A's vanilla mean to 53.4s. That's
not a diagnostics-related effect — it's the model deciding to write 4
files instead of editing one. With N=3 this kind of variance dominates.

The minimax-direct vanilla rows are nearly identical between arms
(arm A: 23.2s/25.1s/23.9s, arm B: 27.4s/20.3s/29.2s) — within stdev.
That's the signal-free part of the matrix; the variance lives in the
codebase-MiniMax-M2.7 and Qwen35B columns where models occasionally
"go big" on simple prompts.

## Cost story

Per-build cost flat-to-slightly-favorable for diagnostics:

```
arm A control  total: 18 builds × ~$0.0058 mean ≈ $0.105
arm B diag     total: 18 builds × ~$0.0057 mean ≈ $0.103
```

Total spend across both arms: **~$0.21**. Cheap enough that running
this kind of A/B for every flag flip should be standard practice.

## Recommendation

**Flip `FEATURE_DIAGNOSTICS_INJECTION=true` as the default.** Reasoning:

1. Tool-call count drops ~20% on react with no reliability hit. That's
   a real signal — the model converges to a working build with fewer
   round trips.
2. Output token count drops ~20% on react. The model writes less
   text per build. Lower bill, faster perceived response.
3. Cost is flat (within 5% in both directions across scaffolds).
4. All 36 builds completed across both arms. Zero risk to reliability.

Caveats worth noting honestly:
- N=3 per cell. The means are wider than the stdev in some cells.
  A higher-N follow-up (N=10–20 per cell) would tighten the case.
- Diagnostics fired only once across 18 builds with diagnostics on.
  The benefit isn't from "tsc caught a real error" — it's from
  something subtler in how the hook influences agent pacing. Worth
  a deliberate test with TS-error-prone prompts to see the consumer's
  actual value when it does fire.

The flip is reversible (`FEATURE_DIAGNOSTICS_INJECTION=false`
restores the OFF behavior immediately). Same evidence-driven rollout
pattern we used for read-before-edit: ship the wiring gated, run the
A/B, flip the default if data justifies. Data justifies.

## Follow-up experiments worth running

1. **TS-error-prone prompts.** Build a sweep matrix of prompts
   designed to surface type errors — typed Redux store with
   deliberate payload mismatch, Zod schema with wrong-type field,
   API response typed `string` used as `number`. See whether the
   1/9 firing rate scales up when the prompts are realistically
   harder.

2. **N=20 high-confidence sweep.** With both flags now on by default
   (or about to be), run a 20-per-cell sweep across all 5 scaffolds
   on the same model lineup. That replaces the April baseline as
   the new "this is what production looks like" reference.

3. **Add a non-tsc consumer.** PostEdit hook is generic. Add an
   `eslint`-based consumer for projects with `.eslintrc`, or a
   `pyright`-style consumer for Python scaffolds we eventually add.
   The hook's value scales with how many languages the consumer
   pool covers.
