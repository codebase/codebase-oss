# Diagnostics-injection validation — N=3 across 3 in-house models (2026-05-08)

Validates commit `4eeddc5e` (`feat(agent): wire tsc diagnostics consumer
into prod build pipeline`). Same matrix shape as the Phase 0 cache
boundary validation so the rows are directly comparable.

Sweep label: `post-diagnostics-injection-2026-05-08-2026-05-08T14-54-40`
(commit SHA `c2e54a70` — runs were captured after `FEATURE_DIAGNOSTICS_INJECTION=true`).

## TL;DR

**Inconclusive — keep the flag off.**

The wiring works (one trace shows a `[Diagnostics]` system-reminder
firing mid-build), no builds regressed, and `read-before-edit` is now
on with zero guard rejections during the sweep. But the comparison to
yesterday's baseline is **contaminated** by a separate Phase-2.1
default flip (`ebc73a23` enforced `FEATURE_READ_BEFORE_EDIT=true`)
that landed between the two sweeps. We can't attribute today's 3–5x
input-token jump to diagnostics injection vs. the read-before-edit
behavior change.

To get a clean signal we'd need a controlled A/B: same git SHA, same
flag posture except `FEATURE_DIAGNOSTICS_INJECTION` toggled. That's
the next experiment.

## What actually fired

| scaffold | model | runs | `[Diagnostics]` firings |
|---|---|---|---|
| react   | MiniMax-M2.7              | 3 | 0 |
| react   | MiniMax-M2.7-highspeed    | 3 | **1** |
| react   | Qwen3.6-35B-A3B-FP8       | 3 | 0 |
| vanilla | (any)                     | 9 | 0 (correct — no `tsconfig.json`) |

The single firing was during MiniMax-direct's first react build. The
build still landed 1 repair attempt (same as the baseline), so we
can't say diagnostics short-circuited the repair loop. We *can* say
the consumer correctly identified TS errors, formatted them as a
reminder, and the agent continued without crashing.

The `9/9` near-zero firing rate on react means: either models wrote
type-clean code on first try (likely on a 2-line "make a counter
component" prompt), or the single-in-flight throttle inside the
consumer dropped concurrent calls during multi-edit cycles. Both are
plausible. A noisier prompt (e.g. "build a typed Redux store") would
likely surface more firings.

## Outcome vs. baseline

```
sweep                    scaffold          n  total_cost  mean_elapsed  mean_repair
post-cache-boundary      react             9  $0.0120     69.8s         1.00
post-diagnostics-i       react             9  $0.0575     51.6s         1.00
post-cache-boundary      vanilla           9  $0.0107     19.5s         0.00
post-diagnostics-i       vanilla           9  $0.0443     18.3s         0.00
```

Read this carefully:

- **Outcomes identical**: 18/18 completed both times, same `1.0`
  mean repair attempts on react. Diagnostics injection didn't
  destabilize anything.
- **Elapsed time DROPPED ~26% on react**: 69.8s → 51.6s. Vanilla
  basically flat. Plausibly because the model is getting better
  feedback faster, or just variance with N=3.
- **Cost went UP ~4–5x across the board** — including on vanilla,
  where diagnostics consumer is a no-op (no `tsconfig.json` →
  immediate return null). That last fact is the key clue: **the cost
  jump can't be from diagnostics, because vanilla never invoked
  diagnostics**.

## What's actually driving the token jump

Reading the per-row data, the input-tokens column is 3–5x higher
across every model and scaffold today. The single biggest variable
that changed since yesterday is `ebc73a23` flipping
`FEATURE_READ_BEFORE_EDIT` to enforce by default. There were **zero
guard rejections** during today's sweep, which sounds like "no
behavior change," but the indirect effects are real:

1. The system prompt now describes a stricter contract (read before
   you edit) that the model honors more carefully.
2. The model produced 5–10x more output tokens per build today
   (e.g. MiniMax-M2.7 react `out=1257` today vs. `out=64` yesterday),
   which inflates every subsequent turn's input cost when the
   conversation is replayed.
3. Or it's just noise from N=3. With three samples per cell the
   stdev is too wide to make confident claims.

This means **the comparison is contaminated**. We changed two
variables between sweeps:
- `FEATURE_READ_BEFORE_EDIT` (off → on)
- `FEATURE_DIAGNOSTICS_INJECTION` (off → on)

We can't cleanly attribute the deltas to either one.

## Cache continued to work

For the one anthropic-protocol model in the matrix
(`MiniMax-M2.7-highspeed`), the static-prefix cache hit on every
build today:

| build | input | cached | hit ratio |
|---|---|---|---|
| react run 1 | 10,255 | 69,680 | 87% |
| react run 2 | 18,876 | 82,794 | 81% |
| react run 3 | 20,437 | 109,022 | 84% |
| vanilla run 1 | 10,695 | 43,113 | 80% |
| vanilla run 2 | 11,919 | 56,114 | 82% |
| vanilla run 3 | 18,871 | 78,006 | 81% |

Higher cache hit ratio than yesterday (74%), and the cached count
grows with build duration as expected (cache accumulates across
turns). Phase 0 still earning its keep.

## Cost per build, by model class

Aggregated across the 18 today's-sweep rows (read this as ground-truth
post-flag-flip pricing for a typical small build):

| model | provider | mean cost / build |
|---|---|---|
| MiniMax-M2.7              | codebase (free)     | $0.0000 |
| MiniMax-M2.7-highspeed    | minimax direct      | $0.0167 |
| Qwen3.6-35B-A3B-FP8       | codebase-qwen (free) | $0.0000 |

The minimax-direct cost is up ~4x from yesterday ($0.004 → $0.017).
If this ratio holds in production, it's a real cost story. But with
N=3 it could easily be variance, and we don't know yet how much of
the increase is read-before-edit vs. diagnostics vs. noise.

## Recommendation

**Keep `FEATURE_DIAGNOSTICS_INJECTION=false` for now.** Don't ship
the flag flip until we have:

1. A controlled A/B where the only flag that changes is
   `FEATURE_DIAGNOSTICS_INJECTION` — both sweeps must run on the
   same git SHA with `FEATURE_READ_BEFORE_EDIT=true` (today's
   default). That isolates the diagnostics effect.
2. Larger N. N=3 makes the stdev wider than the means we're
   comparing.
3. Prompts that actually trigger TS errors. The default sweep
   prompts ("add a counter", "make a theme toggle") are simple
   enough that strong models write type-clean code first try and
   diagnostics never fires. We need at least one prompt designed to
   surface a TS error (e.g. "use a Zod schema with a deliberate
   type mismatch") to actually exercise the consumer.

The wiring is correct, the consumer behaves as designed, and nothing
broke. We just don't have evidence yet that it *helps*. That's a
"keep building, run a real experiment" verdict, not a "ship it."

## Side-finding worth keeping

Today's sweep is also the first one to have `cost_usd` populated for
all 18 rows directly from the harness (commit `22de4555`). Total
sweep spend: ~$0.10 (up from yesterday's ~$0.04). Cheap enough that
running the controlled A/B above is essentially free.
