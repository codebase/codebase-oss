# Qwen 27B vs DeepSeek V4 Flash matched builds

Date: 2026-07-25 EDT / 2026-07-26 UTC

Production code: `1f02627e1c67af233ef0e23beb87768b5253b535`

Endpoints:

- Qwen 3.6 27B FP8: `codebase-qwen/q27fp8`
- DeepSeek V4 Flash: `codebase/d4f`

Both endpoints advertised the requested model ID before the run. Each matched
pair ran concurrently on the same agent code and disposable vanilla scaffold,
with one build per inference endpoint.

## Results

| Scenario | Qwen 27B | DeepSeek V4 Flash |
| --- | --- | --- |
| Polished SaaS landing page | **Completed**, 168.9s, 21,993 output tokens, $0.0472 | QA failed, 463.3s, 46,169 output tokens, $0.0444 |
| Stateful incident workspace | QA failed, 200.8s, 27,922 output tokens, $0.0536 | QA failed, 363.7s, 36,093 output tokens, $0.0325 |
| Canvas arcade game | QA failed, 131.8s, 17,869 output tokens, $0.0322 | **Completed**, 358.5s, 35,321 output tokens, $0.0399 |

The costs above use the configured in-house token rates. They are useful for
relative accounting but are not a measurement of electricity or GPU amortization.

Direct, non-streaming 800-token probes:

| Model | Median raw output speed | Samples |
| --- | ---: | --- |
| Qwen 27B | **185.8 tok/s** | 187.9, 185.8, 164.3 |
| DeepSeek V4 Flash | 147.4 tok/s | 133.8, 147.4, 150.7 |

Median effective build throughput, including tools and QA, was about 136 tok/s
for Qwen and 99 tok/s for DeepSeek.

## Visual and functional review

### Landing page

Qwen produced the strongest artifact in the set: a clean 5,340px page with no
console errors, working annual pricing, navigation, incident timeline, FAQ,
and a coherent editorial visual direction.

DeepSeek rendered only its navigation and an error message. It declared
`createPlusIcon` twice. Its own QA correctly rejected the result.

### Incident workspace

Neither result was usable.

- Qwen emitted TypeScript syntax into `src/incident-store.js` in a plain
  JavaScript scaffold and rendered only the application shell.
- DeepSeek left a malformed expression in `src/pages/overview.js` and rendered
  an explicit route error.

### Canvas game

Qwen was blank. A literal `</parameter>` tool-protocol fragment was written
into `src/game.js`, and the repair pass failed to remove it.

DeepSeek completed after one repair. The game started cleanly with no console
errors, accepted input, and rendered active player, beam, shard, HUD, start,
and game-over states. It was materially slower but was the only usable game.

## Decision

Keep DeepSeek V4 Flash as the general `Codebase Auto` default for now. Qwen is
substantially faster and can produce a better simple visual page, but protocol
leakage and scaffold-language mistakes make it unsafe as the unguarded default.

The evidence supports a router:

1. Use Qwen for simple landing pages and portfolios.
2. Run syntax and preview validation before exposing the result.
3. If Qwen fails validation, hand the existing files to DeepSeek for repair
   instead of restarting the project.
4. Prefer DeepSeek for games.
5. Route complex stateful applications to a stronger model until either
   in-house model passes this scenario reliably.

## Harness findings

- The harness used one hard-coded synthetic user, so cooldown accounting made
  unrelated A/B runs block each other. `test-build.mjs` now accepts `--user`.
- Concurrent disposable previews can race for the same local port.
- Dependency-bearing scaffolds under `/tmp` are denied by the production
  sandbox gate. The comparison used the vanilla scaffold rather than weakening
  the sandbox.
