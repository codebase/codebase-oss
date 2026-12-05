# Semantic Router Production Shadow

Date: 2026-07-28

## Decision

Keep `SEMANTIC_ROUTER_MODE=shadow` and
`SEMANTIC_ROUTER_CANARY_PERCENT=0`.

The recommendation contract and durable receipts are production-ready. The
fixed build-quality gate is not yet green, so Semantic Router must not select
production models.

## Contract And Classification

- Allowed recommendations: `q27fp8`, `d4f`, `deepseek-v4-pro`.
- Fixed classification matrix: 24/24.
- Deployed Codebase policy matrix: 24/24.
- Router contract availability during the policy matrix: 100%.
- Model inference continues to go directly from Codebase to providers.

## Fixed Build Matrix

The production run contained 24 measured turns:

| Category | Passed |
|---|---:|
| Visual landing pages | 4/4 |
| Games | 2/4 |
| Dashboards | 3/4 |
| Routine follow-ups | 4/4 |
| Complex applications | 4/4 |
| Broken-project repairs | 3/4 |
| **Total** | **20/24** |

All 24 turns produced routing receipts and no malformed tool streams were
observed. The failed cases were two D4F game timeouts, one incomplete Svelte
dashboard, and one transient preview repair failure.

## Qwen Transport Repair

Production originally had no enabled `codebase-qwen` provider despite allowing
the router to recommend `q27fp8`. After enabling the configured endpoint:

- Authenticated `/models` advertised `q27fp8`.
- Small Anthropic and OpenAI tool probes passed.
- A full Anthropic agent request crashed the vLLM compatibility shim, and later
  turns returned `fetch failed`.
- Codebase fell back to D4F on every useful turn.

Release `81f0549d` switched `codebase-qwen` to vLLM's native
OpenAI-compatible endpoint. A matched production follow-up then:

- completed in 39.4 seconds;
- changed exactly one file;
- made one tool call;
- passed scaffold and Docker build validation;
- used 127,238 input and 136 output tokens;
- produced no provider fallback or governor intervention.

This fixed the deterministic Anthropic-shim failure but did not make the
inference server reliable. Later full-context follow-ups intermittently returned
Cloudflare 502 or `fetch failed` and correctly fell back to D4F. Pointing the WDC
app directly at `10.0.0.92:8001` removed Cloudflare from the path but still
reproduced the full-stream disconnect. Small model and tool-call probes continued
to pass. Qwen therefore remains a serving/runtime blocker for canary, not a
router-contract blocker.

Release `088d1b8d` added durable receipts for explicit model choices. A failed
Qwen attempt now records selected `q27fp8`, actual `d4f`, the provider fallback,
QA, repairs, tokens, cost, and duration instead of disappearing from routing
telemetry.

### Dedicated-GPU repair

The full-context disconnect was reproduced with a progressively larger,
22-tool OpenAI request while checking `process_start_time_seconds` after every
turn:

- 8k and 32k rough-token requests completed;
- the roughly 64k request caused EngineCore to exit and the container to
  restart;
- container logs showed a CUDA OOM in the Qwen GDN long-prefill kernel: only
  326 MiB remained when the kernel requested another 376 MiB.

The Qwen GPU was incorrectly shared with NeuTTS (5.2 GiB) and ComfyUI
(0.55 GiB). Both were stopped, ComfyUI was disabled, and Qwen retained its
existing FP8 weights, 262,144-token context, MTP speculative decoding, BF16 KV
cache, and `gpu-memory-utilization=0.86`.

Post-fix serving evidence, with Qwen as the only CUDA process:

- one 84,997-token request completed without restart;
- two concurrent 84,997-token requests completed in 41.7 seconds each;
- two concurrent 128,950-token requests completed in 34.8 seconds each;
- two concurrent 203,122-token requests completed in about 66 seconds each;
- a real 30-tool-call Codebase build completed in 326.6 seconds, persisted 22
  files, reached preview-ready state, returned HTTP 200, and rendered in
  Chromium with zero page or request errors.

The real-build preview is `/preview/76737dae/`. Qwen remains hidden from
production users until the post-repair fixed matrix and shadow gates pass.

## D4F Latency Control

A fresh `Circuit Bloom` game was run at concurrency one to separate model
behavior from queue pressure.

Control with extended thinking enabled:

- completed with durable QA `PASS`;
- 968 seconds wall time;
- one repair;
- 942,010 input and 102,147 output tokens;
- first file write after roughly 10 minutes 48 seconds.

Matched A/B with `CODEBASE_D4F_ENABLE_THINKING=false`:

- hit the 15-minute backend timeout;
- QA did not run;
- 941,591 input and 91,058 output tokens;
- first file write after roughly 9 minutes 46 seconds.

The request-level setting did not materially reduce context growth or latency
and made the matched outcome worse. Production was returned to
`CODEBASE_D4F_ENABLE_THINKING=true`. The flag remains available as an
environment rollback/control, but it is not a validated optimization.

## Rollout Gate

Before 5% canary:

1. Complete a new fixed 24-build matrix after the Qwen transport repair.
2. Keep router availability above 99%.
3. Eliminate D4F game timeouts or change the serving behavior without reducing
   context size or model quality.
4. Make Qwen full-context streaming reliable under the real Codebase tool
   payload, not only small health probes.
5. Confirm no material completion or QA regression and acceptable route cost.
6. Observe production shadow recommendations for 24 hours.
