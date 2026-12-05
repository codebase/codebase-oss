# Phase 0 cache-boundary validation — N=3 across 3 in-house models (2026-05-07)

Validates the Phase 0 work in `6a986b62 perf(agent): split system prompt
at cache boundary for prefix reuse`. The change splits the system prompt
into a static prefix (`BASE_INSTRUCTIONS`) and a dynamic suffix at the
`SYSTEM_PROMPT_DYNAMIC_BOUNDARY` sentinel; the Anthropic provider emits
both halves with `cache_control: ephemeral` so the static prefix
survives volatile-section changes across builds.

Sweep label: `post-cache-boundary-2026-05-07-2026-05-08T03-58-05`
(commit SHA `375aa630` — runs were captured after the FileStateCache
commit landed because `375aa630` was HEAD when the script started, but
neither cache-boundary nor FileStateCache changed for this sweep).

## TL;DR

**Phase 0 works.** On the only model in this sweep that exercises
`cache_control` (MiniMax-M2.7-highspeed, anthropic protocol),
**~13,000 input tokens of the static prefix are served from cache on
every build, run after run** — a 73–80% reduction in fresh input
tokens. The OpenAI-protocol providers (Codebase MiniMax-M2.7 and
Codebase Qwen 35B) show `cached_input_tokens=0` because they don't
honor `cache_control`, but they completed successfully — no Phase 0
regression.

| model | cached / fresh in-tokens | hit-rate | vanilla N=3 | react N=3 |
|---|---|---|---|---|
| MiniMax-M2.7-highspeed (anthropic) | **13,039 / 4,405** | **74%** | 3/3, 26.3 ± 5.0s | 3/3, 79.3 ± 16.6s |
| MiniMax-M2.7 (codebase, openai) | 0 / 18,266 vanilla, 17,244 react | 0% | 3/3, 13.0 ± 2.5s | 3/3, 60.8 ± 21.0s |
| Qwen3.6-35B-A3B-FP8 (codebase-qwen, openai) | 0 / 17,640 vanilla, 19,538 react | 0% | 3/3, 19.3 ± 1.8s | 3/3, 69.4 ± 17.4s |

Total **18/18 builds completed**. No crashes, no qa_failed, no rolled_back.

## What `cached_input_tokens=13,001` proves

On the anthropic-protocol model:

| run | scaffold | input_tokens | cached_input_tokens | conv_tokens |
|---|---|---|---|---|
| 1 | vanilla | 4,162 | **13,001** | 13,375 |
| 2 | vanilla | 4,442 | **13,001** | 13,468 |
| 3 | vanilla | 3,314 | **13,001** | 12,636 |
| 1 | react   | 4,780 | **13,114** | 14,077 |
| 2 | react   | 5,739 | **13,114** | 15,630 |
| 3 | react   | 3,993 | **13,114** | 14,961 |

`cached_input_tokens` is **identical across all three vanilla runs and
identical across all three react runs**. The runs use different prompts,
different intermediate states, different file-creation patterns — yet
the cached-prefix size is constant. That is the static prefix
(`BASE_INSTRUCTIONS` + the cacheable scaffold sections) cache-hitting
exactly as the boundary marker was designed to make happen.

The 113-token gap between vanilla (13,001) and react (13,114) is
consistent across runs — almost certainly the scaffold-specific portion
of the cacheable prefix (scaffold orientation block, scaffold facts,
protected-paths list — all static within a scaffold's lifetime).
Different scaffold → different static block → different cache key.

## How this differs from the April baseline

The April rows in `sweep-history.csv` used `qwen3.6-27b` on Cerebras —
a different provider and model. Their `cached_input_tokens=24960` on
some rows is **OpenAI-style auto-caching** from Cerebras (provider-
managed, no application opt-in needed). Comparing those numbers to ours
isn't apples-to-apples. The right comparison was within this sweep,
across providers:

- Anthropic-protocol model: **74% input-cache hit rate from Phase 0
  cache_control breakpoints**.
- OpenAI-protocol models: **0% application-level cache** in this matrix.
  Cerebras showed auto-cache on April qwen rows; Codebase Qwen 35B and
  Codebase MiniMax-M2.7 do not (at least not at the volumes / TTLs
  these tests hit).

For multi-provider cost optimization, this means:

1. Anthropic-protocol (Claude, MiniMax direct, anything else routed
   through `streamChatAnthropic`) gets the Phase 0 win automatically.
2. OpenAI-protocol providers need their own cache layer if we want
   parity. Some upstream providers offer it (Cerebras auto-cache,
   OpenAI `prompt_tokens_details.cached_tokens`); some don't. Worth
   confirming which of our OpenAI-route providers expose a cached-
   token field and surfacing in the registry.

## Cost estimate (back-of-envelope)

MiniMax-M2.7-highspeed pricing: $0.60/M input, $2.40/M output. Cache-
read is conventionally billed at ~10% of standard input ($0.06/M).

Per build on minimax-direct (mean across 6 runs):

| component | tokens (mean) | rate | cost |
|---|---|---|---|
| fresh input | 4,405 | $0.60/M | $0.0026 |
| cache_read | 13,039 | $0.06/M | $0.0008 |
| output | 145 | $2.40/M | $0.0003 |
| **total** | | | **$0.0037** |

Counterfactual without Phase 0 (single-block cache: dynamic-section
change busts the whole prefix):

| component | tokens | rate | cost |
|---|---|---|---|
| input (full, uncached) | ~17,400 | $0.60/M | $0.0104 |
| output | 145 | $2.40/M | $0.0003 |
| **total** | | | **$0.0107** |

**~65% cost reduction on minimax-direct per build.** Multiplied by
the build volume your platform handles, that's the headline number to
take to the team.

## Build-quality regression check

Outcome distribution: 18 completed, 0 anything-else. Per-scaffold means:

```
scaffold          model                    runs  elapsed (s)  tools
scaffold-vanilla  Codebase Auto            3/3   13.0 ± 2.5   7.3
                  MiniMax direct (anthr.)  3/3   26.3 ± 5.0   7.0
                  Codebase Qwen 35B        3/3   19.3 ± 1.8   6.0
scaffold-react    Codebase Auto            3/3   60.8 ± 21.0  9.0
                  MiniMax direct (anthr.)  3/3   79.3 ± 16.6 10.0
                  Codebase Qwen 35B        3/3   69.4 ± 17.4  9.0
```

`scaffold-vanilla` is consistent and tight across all three models
(13–26s; tool count 6–7). `scaffold-react` shows the expected larger
elapsed and higher variance — react rebuilds via vite dist/, more
moving parts, repair loop fires once per react run for two of the
three models. None of that points at a Phase 0 regression — it's the
same shape we saw in April.

## Caveats and follow-ups

1. **`cost_usd` column is empty.** The CSV writer reads `r.usage.cost`
   but no upstream component computes it. Wiring a cost calculator
   (model pricing × token classes, with cache-aware discount) is the
   next telemetry win — without it the CSV can't surface dollar
   savings, only token savings.

2. **N=3 per (model, scaffold) is small.** For statistical claims
   about reliability or elapsed-time deltas vs April, run N=10–20.
   For cache-hit validation this sample is sufficient — the same
   number repeats six times across runs that vary widely in everything
   else, which is itself the proof.

3. **OpenAI-protocol cache parity.** Both Codebase MiniMax-M2.7 and
   Codebase Qwen 35B show `cached_input_tokens=0`. If the provider
   does offer prompt-cache fields, we may not be reading them
   correctly on the openai path. `buildEventProcessor.js:475-478`
   already extracts `prompt_tokens_details.cached_tokens` for OpenAI
   responses, so the gap may be upstream (provider doesn't return it)
   rather than in our parser. Worth confirming with each provider's
   docs.

4. **Convex `questionHistory` validator error** fires once per build
   in the log. Background mutation, non-fatal — but it's noisy and
   should be cleaned up. Not a Phase 0 concern.

5. **FileStateCache (commit `375aa630`) was telemetry-only during
   this sweep.** No `read-before-edit guard would have rejected`
   warnings appeared, which means every model in this matrix DID
   read before editing. Good signal that flipping
   `FEATURE_READ_BEFORE_EDIT=true` would not break these flows. A
   separate sweep with the flag on (and a wider scaffold matrix)
   would confirm this for production.

## Sweep matrix details

```
Model                         Provider            Protocol    Cache hit    Outcome
─────────────────────────────────────────────────────────────────────────────────
MiniMax-M2.7                  codebase            openai          0%       3/3, 3/3
MiniMax-M2.7-highspeed        minimax direct      anthropic      74%       3/3, 3/3
Qwen3.6-35B-A3B-FP8           codebase-qwen       openai          0%       3/3, 3/3

Scaffolds: scaffold-vanilla, scaffold-react
N per (model, scaffold): 3
Total runs: 18
Total wall-clock: ~15 min
Sweep dir: /tmp/sweep-post-cache-boundary-2026-05-07-2026-05-08T03-58-05
```

CSV rows appended to `docs/benchmarks/sweep-history.csv` with sweep_label
`post-cache-boundary-2026-05-07-2026-05-08T03-58-05`. 18 rows.
