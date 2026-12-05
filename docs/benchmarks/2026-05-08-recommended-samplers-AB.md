# Recommended sampler settings + install-guard — N=10 A/B (2026-05-08)

Re-runs the N=10 baseline matrix after two changes landed:

- `c2fbc4cc` — package-install guard (refuses `npm install <pkg>`,
  `npm cache clean`, `--force`)
- `2fbb449a` — per-model sampler settings from official model cards
  (MiniMax M2 family: temp 1.0 + top_p 0.95; Qwen3 family: temp 0.7 +
  top_p 0.8 + top_k 20; Llama 3.1: temp 0.6 + top_p 0.9; ZAI GLM 4.7:
  temp 0.6 + top_p 0.95)

Same matrix as `n10-baseline`: 3 in-house models × {vanilla, react} ×
N=10 = 60 builds. Sweep label
`n10-with-recommended-sampler-2026-05-08`. Both arms:
60/60 completed.

## TL;DR

**Headline win is real and large: the MiniMax-M2.7-via-codebase react
cell — the one with 2/10 outliers (223s and 478s) in the prior
baseline — is now tight at 50.5s with zero outliers.** That's ~2.4×
faster, ~50% fewer tool calls, ~50% less input tokens than before.

Mixed signals elsewhere:

- MiniMax-M2.7 codebase **vanilla** has 2/10 NEW outliers (133s text-only
  run, 246s zero-everything run that looks like a stream stall). Those
  drag the mean from 22 → 55s. Drop the two outliers and it's 21.4s —
  basically identical to baseline.
- MiniMax-M2.7-highspeed react cost rose 33% ($0.020 → $0.027). The
  model uses ~25% more tool calls per build with top_p 0.95 added on
  top of temp 1.0. Same outcomes (10/10 completed).
- Qwen3.6-35B-A3B-FP8 essentially unchanged (no harm done).
- Total sweep spend: $0.357 → $0.415 (+16%).

## Per-cell aggregates

```
arm        model                     scaffold   n   cost/build  elapsed   tools   in_tok    out_tok
A_before   MiniMax-M2.7              react      10  $0          120.2s    16.30   281,253   2,590     ⚠️ 2 outliers
B_after    MiniMax-M2.7              react      10  $0           50.5s     8.20   145,404   1,849     ✅ 0 outliers
A_before   MiniMax-M2.7              vanilla    10  $0           22.2s     8.20   106,970   1,795
B_after    MiniMax-M2.7              vanilla    10  $0           55.3s     7.00    88,857   1,512     ⚠️ 2 new outliers (text-only, stall)
A_before   MiniMax-M2.7-highspeed    react      10  $0.0203      62.8s     6.80    18,673   1,594
B_after    MiniMax-M2.7-highspeed    react      10  $0.0270      67.6s     8.50    26,450   1,842     +33% cost, +25% tools
A_before   MiniMax-M2.7-highspeed    vanilla    10  $0.0154      29.9s     6.00    14,059   1,327
B_after    MiniMax-M2.7-highspeed    vanilla    10  $0.0145      26.9s     5.70    13,700   1,052     slight win
A_before   Qwen3.6-35B-A3B-FP8       react      10  $0           49.2s     7.90   135,473   1,601
B_after    Qwen3.6-35B-A3B-FP8       react      10  $0           50.3s     7.80   132,106   1,736     unchanged
A_before   Qwen3.6-35B-A3B-FP8       vanilla    10  $0           21.9s     6.50    92,181   1,987
B_after    Qwen3.6-35B-A3B-FP8       vanilla    10  $0           23.9s     6.70   107,316   2,158     unchanged
```

## What killed the codebase-react outliers

The two prior outliers were `npm install typescript` spirals (run 3,
223s) and `ls/cat node_modules` toolchain investigations (run 7, 478s).

The package-install guard (commit `c2fbc4cc`) directly blocks the
run-3 class — the model can't burn turns reinstalling typescript
because every `npm install <pkg>` variant gets refused at the tool
layer. Run-7's pattern (read-only investigation) wasn't directly
blocked, but its absence from the new sweep is suggestive: with
`temperature: 1.0` and `top_p: 0.95` (the official MiniMax-M2 sampler
recommendations), the model converges faster on a fix instead of
exploring node_modules.

10/10 react runs in 41–72s range. Tightest distribution we've
measured on this cell.

## What's wrong with the codebase-vanilla cell now

The "regression" from 22s → 55s mean is two outlier runs:

```
run 7  elapsed=133.7s tools=4   shell=0  files=0  in=73,568   out=754      ← text-only, no acting
run 9  elapsed=246.4s tools=0   shell=0  files=0  in=0        out=0        ← stream stall? data anomaly
```

The other 8 runs:

```
run 1  10.1s   |  run 2  18.8s   |  run 3  18.6s   |  run 4  16.6s
run 5  44.0s   |  run 6  36.4s   |  run 8  16.5s   |  run 10 12.1s

mean (excluding 7+9): 21.6s — within stdev of the baseline cell's 22.2s
```

Run 9's `0 in / 0 out / 0 tools` line is suspicious — looks like a
stream stall or a harness bug rather than a real model run. Worth a
trace dive but doesn't invalidate the headline win.

Run 7 (133s, 4 tools, 0 file changes) is a "model emitted text but
didn't commit to a tool call" build — the governor is supposed to
catch this with text-only nudges (max 3). Probably fired the cap
and the build aborted at ~2 minutes.

Neither outlier is a "spiral the toolchain" pattern. Different failure
mode, not addressed by either of today's fixes.

## What changed on highspeed-react

`MiniMax-M2.7-highspeed` was already getting `temperature: 1.0` from
the provider-level defaults; this commit added `top_p: 0.95`. With
both set:

- Tool calls: 6.8 → 8.5 (+25%)
- Input tokens: 18,673 → 26,450 (+42%)
- Output tokens: 1,594 → 1,842 (+16%)
- Cached tokens: ~30K → ~30K (unchanged — Phase 0 still working)
- Cost: $0.020 → $0.027 (+33%)

`top_p: 0.95` is the sampling cap from MiniMax's HuggingFace model
card. It didn't change correctness (10/10 still completed) but did
make the model more exploratory — more tool calls, more text per
turn. Whether that's actually "better" reasoning or just spending
more is hard to say from N=10.

If you want to optimize for cost on highspeed, dropping top_p back to
the API default (probably 1.0 unconstrained or a tighter cap) would
likely save ~25% per build. If you want maximum-quality output and
don't mind the cost bump, keep top_p 0.95 since it matches the
official rec.

## Recommendation

**Keep both changes.** Net of all the cells:

- One huge win (codebase-react went from worst to best — outliers gone)
- One genuine cost increase (highspeed-react +33%, but on the paid
  model where production volume is small — $0.027/build × 100
  builds/day = $2.70/day, not material)
- Two genuine no-ops (Qwen unchanged, highspeed-vanilla unchanged)
- Two outliers in a new cell (codebase-vanilla) that look like
  separate failure modes from what we fixed — worth a follow-up
  investigation, not a rollback

The cost of running this A/B was $0.42 — comparable to a single
chat session with a strong paid model. Cheap evidence that the changes
are net-positive even if the win isn't uniform.

## Open follow-ups

1. **Run 9's zero-everything record.** Either a real "agent wakes up,
   does nothing, ages out" build (governor should catch this faster)
   or a harness bug where the trace failed to capture activity. Worth
   a 30-minute trace dive.

2. **Highspeed-react cost.** If we care, run a 3-arm sweep on
   minimax-direct: top_p 1.0 vs 0.95 vs 0.90. Pick the lowest top_p
   that still gives 10/10 completion and tight elapsed.

3. **Run-7-style "text only no acting" pattern.** Governor has
   text-only nudge logic but it fired and didn't help (build still
   completed at 133s). Worth tightening: 1 text-only turn → 1 nudge,
   2 → stop, vs current 3-strike rule.

4. **Wider scaffold matrix.** Today's matrix is vanilla + react.
   Adding next/svelte/chatbot at N=10 each (~$0.30 more) would give
   the full reference baseline. Skipped this round to keep the A/B
   tight; worth doing once the outlier patterns are settled.
