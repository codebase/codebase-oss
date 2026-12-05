# Three-way comparison: broken vs corrected vanilla prompt (2026-05-08)

The first two N=10 sweeps used a vanilla prompt the scaffold already
satisfied (theme toggle was already shipped). This sweep replaces the
prompt with one that actually requires new work. **Establishes the
new reference matrix.** Same models, same react prompt across all
three sweeps; only the vanilla prompt + the in-flight code state
differ between arms.

| arm | label | git SHA | vanilla prompt asks for | install guard | sampler recs |
|---|---|---|---|---|---|
| A | `n10-baseline-2026-05-08` | `f493218a` | theme toggle (already shipped) | ❌ | ❌ |
| B | `n10-with-recommended-sampler-2026-05-08` | `2fbb449a` | theme toggle (already shipped) | ✅ | ✅ |
| C | `n10-corrected-vanilla-prompt-2026-05-08` | `7416326b` | recent-visits widget (not shipped) | ✅ | ✅ |

## Per-cell aggregates across the three arms

```
                                                         ok/n  cost/build  elapsed   tools   files   in_tok
MiniMax-M2.7 (codebase, free)         × vanilla
  A_baseline    broken-prompt (no-op)                    10/10  $0          22.2s     8.20    1.30    106,970
  B_sampler     broken-prompt (no-op)                    10/10  $0          55.3s     7.00    1.20     88,857
  C_corrected   real work                                10/10  $0          53.3s    15.00    3.90    225,697

MiniMax-M2.7 (codebase, free)         × react
  A_baseline    real work                                10/10  $0         120.2s    16.30    8.40    281,253  ⚠️ 2 outliers
  B_sampler     real work                                10/10  $0          50.5s     8.20    7.40    145,404
  C_corrected   real work                                10/10  $0          86.3s     7.50    7.10    128,829

MiniMax-M2.7-highspeed (paid, anthr.) × vanilla
  A_baseline    broken-prompt (no-op)                    10/10  $0.0154     29.9s     6.00    0.90     14,059
  B_sampler     broken-prompt (no-op)                    10/10  $0.0145     26.9s     5.70    0.00     13,700
  C_corrected   real work                                10/10  $0.0664     79.7s    15.40    4.20     81,244

MiniMax-M2.7-highspeed (paid, anthr.) × react
  A_baseline    real work                                10/10  $0.0203     62.8s     6.80    6.50     18,673
  B_sampler     real work                                10/10  $0.0270     67.6s     8.50    7.10     26,450
  C_corrected   real work                                10/10  $0.0217     67.9s     7.40    7.00     19,538

Qwen3.6-35B-A3B-FP8 (codebase-qwen)   × vanilla
  A_baseline    broken-prompt (no-op)                    10/10  $0          21.9s     6.50    1.00     92,181
  B_sampler     broken-prompt (no-op)                    10/10  $0          23.9s     6.70    0.90    107,316
  C_corrected   real work                                 9/10  $0          69.6s    13.30    2.20    228,229  ⚠️ 1 crash

Qwen3.6-35B-A3B-FP8 (codebase-qwen)   × react
  A_baseline    real work                                10/10  $0          49.2s     7.90    7.00    135,473
  B_sampler     real work                                10/10  $0          50.3s     7.80    7.00    132,106
  C_corrected   real work                                10/10  $0          51.3s     8.00    7.10    140,239
```

## What the corrected sweep teaches us

### The vanilla cell measurements before C were meaningless

A and B's vanilla numbers (~22-55s, $0.014-0.015, 1.0-1.3 files) were
measuring **how fast the model recognizes "already done"** for a prompt
the scaffold satisfied. C's numbers (~53-80s, $0.066, 2-4 files) are
the first measurement of **actual work**: the model has to wire a
storage helper, listen to router events, render a list in
`home.js`, and persist to `localStorage`.

The 4× cost increase on `MiniMax-M2.7-highspeed` × vanilla
($0.015 → $0.066) is real and reflects what an actual user prompt
costs on the paid Anthropic-protocol path.

### React cell variance was wider than B suggested

| sweep | MiniMax-M2.7 codebase react |
|-------|---|
| A_baseline (no install guard) | 120.2s mean (skewed by 2 outliers — 223s, 478s) |
| B_sampler (install guard + sampler recs) | **50.5s** ← N=10 noise low end |
| C_corrected (identical code, identical react prompt as B) | **86.3s** ← same conditions, different sample |

**Same git SHA, same prompt, different mean.** The B and C arms
differ only in the vanilla prompt (which doesn't affect react runs).
That tells me B's tight 50.5s number was partly N=10 noise; the
"real" mean post-install-guard is somewhere in the 50-86s band.

The install-guard win is still real: zero outliers in either B or C
(was 2/10 in A), tools-per-build dropped from 16.3 → ~8 (consistent
across B and C). But I overstated the elapsed-time win in the prior
A/B doc — the underlying improvement is more like 1.4× steady-state
than 2.4×.

### Vanilla now meaningfully harder than react

Counterintuitive, but the data are clean: **with real prompts on
both, vanilla takes more tools and more tokens than react**.

```
                  tools/build   files/build   in_tokens/build
vanilla (real)    13-15          2-4           80K-230K
react (real)      7-8            7             20K-145K
```

Why? The "Recent visits widget" prompt requires gluing together a
storage helper, the router (to detect navigation), the home page,
and a small render. Vanilla scaffolds expose these as separate
modules (`src/storage.js`, `src/router.js`, `src/pages/home.js`),
so the model touches more files even when total file *count* is
lower than react. React's "replace App.tsx with a counter" is a
single-file rewrite — fewer architectural seams to navigate.

This challenges a benchmarking assumption: "vanilla = simple,
react = complex" is wrong. **Architectural depth, not framework,
predicts cost.**

### One real crash worth chasing

`Qwen3.6-35B-A3B-FP8 / vanilla / run 4`:

```
outcome    : crashed
tools      : 43       (cell mean: 13.3 — 3× normal)
files      : 3        (some progress before the loop)
in_tokens  : 841,876  (cell mean: 228,229 — 3.7× normal,
                       hit/exceeded the 262K context window 3×)
elapsed    : 100.4s
```

The model accumulated 3× the model's context window's worth of
input tokens before crashing. Different shape from the package-install
spiral the new guard fixed (run 4 had only 0 shell calls in the
file output). This is a **real tool-call runaway**, not a guard-
covered class. Worth a separate trace dive — see the follow-up
investigation doc.

## Cost picture for production planning

For the only paid model in the matrix (`MiniMax-M2.7-highspeed`),
real-work means:

```
vanilla real-work:  $0.066/build mean, ~80s elapsed, ~15 tools
react real-work:    $0.022/build mean, ~68s elapsed, ~7 tools
```

A user mixing both scaffolds at, say, 50/50 ratio is paying ~$0.044
per build on the paid tier. At 100 builds/day that's $4.40/day —
material cost, but free in-house models absorb most production
volume so the per-user real number is much lower.

## What's the new reference matrix

**`n10-corrected-vanilla-prompt-2026-05-08-2026-05-08T23-32-00`** is
the new "this is what production looks like." Future changes should
be A/B'd against this, not against the prior arms whose vanilla cells
measured the wrong thing.

## Open follow-ups

1. **Qwen35B vanilla crash triage** — see follow-up doc.
2. **Update prior comparison docs** with corrections noted here.
   Specifically: `2026-05-08-recommended-samplers-AB.md` overstates
   the codebase-react win (50.5s was N=10 noise low end, not stable).
3. **Run another sweep at higher N** (N=20-30) once the Qwen35B
   crash class is mitigated. The cell-level stdev at N=10 is ~30-50%
   of the mean for several cells, which makes small effects
   (5-15%) impossible to distinguish from noise.
