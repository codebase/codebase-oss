# DOX: Backend Lib

## Purpose

- Own backend shared utilities: env loading, logging, Convex clients, Sentry, auth/session helpers, encryption support, and low-level reusable helpers.

## Local Contracts

- Env helpers must keep required/optional config explicit and should not hide missing production secrets.
- Convex client helpers must preserve token-bound acting-as behavior when calling user/admin-scoped functions.
- Logging/error capture must redact secrets and sensitive tokens.
- Callers that need response-body timeout/cancellation coverage use `fetchWithRetry`'s `readResponse` callback; returning a raw Response ends the helper's deadline at headers.
- BullMQ registers per-job cancellation before processor imports/session restore. Session cancellation removes waiting jobs and aborts a local owning worker if it wins the pickup race; an unconfirmed locked job is not a successful Stop.

## Work Guidance

- Keep retry/error classification centralized.
- Avoid importing application routes/services into low-level lib modules.

## Verification

- Run backend tests that cover changed helpers.
- Run `npm run build:trpc` for TypeScript/lib contract changes.

## Child DOX Index

- No child DOX files yet.
