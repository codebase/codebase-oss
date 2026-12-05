# DOX: Backend Agent

## Purpose

- Own LLM-driven build orchestration, prompts, native streaming, planning, tool-call coordination, compaction, and scaffold/build behavior.

## Ownership

- Tool implementations live in `../tools/`.
- Provider adapters live in `../providers/`.
- WebSocket delivery of agent events lives in `../ws/`.
- Durable project/session persistence lives in Convex/services rather than in-memory-only state.

## Local Contracts

- Agent prompts and tool policies are security-sensitive. Do not instruct models to bypass filesystem, shell, secret, ownership, or approval constraints.
- Keep generated project writes inside the project workspace/sandbox.
- Tool call event names and result shapes must stay compatible with frontend workspace handlers.
- Build events are session-scoped and must reach every authorized connected tab; do not deduplicate delivery by user identity because each tab owns independent UI state.
- Compact routing receipts may classify traffic only from the trusted server-side QA session marker; never persist tester identity, prompts, messages, or generated code in observability rows.
- Live build/key budgets and credit progress must price the per-model token ledger, not reprice aggregate tokens at the final repair model. Fallback budget baselines must snapshot model buckets without sharing mutable references.
- User-facing credit progress uses the internal read-only retail quote, not wholesale budget cost. Quote failures never block model work; late/stale quotes cannot overwrite settlement. Publish the actual terminal charge, including zero, independently of usage-log/balance refresh failures.
- Build debits and their single history row use one atomic settlement across model segments. Do not append a second zero-charge row or emit a fabricated final zero when the settlement response is unknown; preserve the build key for reconciliation.
- Narration batches retain tool identity: consecutive read/search/list-only batches share one review update rather than repeated chat bubbles. Only consume the captured batch after narration, preserving actions arriving in flight; detailed tool events remain unchanged.
- Opening narration is context for the first periodic update. Build cleanup aborts narration delivery, including in-flight deltas/finals, so an obsolete update cannot arrive after QA or completion.
- Narrators receive the customer request from `lastFollowUpPrompt`, never the enriched builder prompt with source/tool instructions. They observe activity and must not impersonate the executor or request project files from the customer.
- Provider fallback awaits an optional `beforeFallback` admission hook before contacting the next model, including a primary skipped by its availability breaker. Rejected admission must stop the chain.
- OpenRouter turn overrides must not change the registered model or its privacy/price policy. Do not forward internal adapter flags or unsupported parallel-tool parameters.
- Build and compaction calls carry the server-owned session ID for hashed OpenRouter affinity. Preserve cache reads, writes and complete reported provider expense through per-model usage; incomplete cost coverage uses the conservative rate card. Live budgets never fall below the rate-card estimate due to a discounted expense. Cache misses never affect build verdicts.
- Game QA must retain KAPLAY fatal-error events from load as well as interaction; an engine-caught drawing exception is not an advisory console message. Ordinary application logging remains advisory.
- Browser completion QA must exercise safe visible search and prefilled sign-in paths,
  and must hard-fail runtime/request defects or overflow at both mobile and
  tablet widths. Keep destructive, payment, sign-out, and unfilled forms out
  of automated interaction checks.

## Work Guidance

- Evaluate the terminal build outcome before emitting completion. An available preview does not prove the requested change finished: incomplete attempts retain the preview, carry a durable needs-attention status and an uncharged message, and cannot be overwritten by a success summarizer.
- Web search receives the build AbortSignal and bounds both headers and response-body parsing to 30 seconds; a paid search is not automatically retried.
- A build owns an abort controller before routing, access checks and capacity waiting; the same controller transfers into its live run. Canceled waiting slots reject without executing later, disappear from live queue counts, and release reservations only after in-flight preparation unwinds.

- Prefer extending existing prompt composers, stream processors, and guard logic over adding parallel paths.
- When changing model behavior, include tests around event parsing, tool-call handling, and failure cases where practical.

## Verification

- Run backend tests matching `agent`, `stream`, `conversation`, `guard`, or affected module names.
- For scaffold/build behavior, also run relevant scaffold smoke or canary scripts when feasible.

## Child DOX Index

- No child DOX files yet.
