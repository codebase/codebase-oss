# DOX: WebSocket Backend

## Purpose

- Own WebSocket connection handling, build/chat event routing, presence, streaming status, and bridge events consumed by the workspace UI.

## Ownership

- Agent stream production lives in `../agent/` and `../codex/`.
- Frontend consumption lives in `../../app/(app)/workspace/hooks/` and workspace components.

## Local Contracts

- Event names and payload shapes are compatibility contracts with the workspace frontend.
- Authenticate/authorize session and project access before streaming private build state.
- Be conservative with broadcast scope; avoid leaking one user's build/session events to another connection.
- Follow-up model context must come from bounded customer-facing history, not the raw agent/tool transcript or an extra summarization model call.

## Work Guidance

- Keep event translation centralized and test edge cases: reconnects, cancellation, failed builds, tool errors, and partial streams.
- Do not put durable business state only in WebSocket memory.
- Queue admission either returns a real job or throws a typed refusal. A recent successful duplicate is a persisted rejection, never a silent null followed by "Build starting"; cancelled and failed turns remain retryable.
- Stop removes waiting jobs or signals their owning worker; do not acknowledge cancellation if neither can be confirmed. A canceled pre-queue request retains its pending marker until admission/context cleanup finishes, so an early Retry cannot clear its cancellation guard or revive it.

## Verification

- Run backend tests covering `ws`, `stream`, `buildHandlers`, or affected event modules.
- Run frontend workspace handler tests when event payloads change.

## Child DOX Index

- No child DOX files yet.
