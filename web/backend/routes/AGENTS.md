# DOX: Express Routes

## Purpose

- Own Express REST APIs, OAuth/device flows, deploy APIs, domain APIs, v1 API endpoints, preview endpoints, referrals, gallery, and backend route tests.

## Ownership

- tRPC procedures live in `../trpc/`.
- Next.js route handlers live in `../../app/api/`.
- Business logic should live in `../services/` when reused or complex.

## Local Contracts

- Every route that reads or mutates user/project data must verify auth and ownership server-side.
- API-key and OAuth bearer scopes must be checked before privileged operations.
- Legacy project list/source/files/Git/import/metadata/export operations require `projects` in addition to ownership. Private preview token/readiness and image routes preserve signed anonymous-owner access, whose verified identity carries `projects`.
- Hosted MCP authenticates before SDK dispatch, caps parsed JSON at 1 MiB in the server, and sets `maxToolInputElements` to 10,000; an SDK upgrade alone does not enable the argument collection limit.
- Build cancellation retains an existing completed preview and supports owner-scoped queued GUI jobs through the API. Return `cancel_unconfirmed` (503) rather than claiming success if queue removal/worker signaling fails.
- Deploy/domain/session/transcript routes must fail closed on missing ownership or unavailable backing data.
- Workspace build-log writes must derive the session owner from verified auth and cap persisted timeline entries server-side.
- Do not expose provider secrets, OAuth tokens, encrypted credentials, or stack traces.
- Stable published-site URLs must revalidate the current domain binding; never copy immutable versioned-object caching onto those URLs or cache missing assets.
- Codebase-hosted Base publishes may inject only the server-owned platform Builder Code; preserve the project's Builder Code and reject project control of the platform slot.
- Preview HTML must install project-scoped `localStorage` and `sessionStorage` before generated app scripts run. Do not migrate unscoped origin data into a project because another preview may own the same key.
- Hosted inference prices each provider attempt at its served model, rechecks balance/model access before fallback, and returns sanitized token/cache usage plus acknowledged charged credits. Never label failed settlement as a zero-credit charge.

## Work Guidance

- Keep route handlers thin and testable with mocked services.
- Preserve OpenAPI/API docs when changing public v1 endpoints.

## Verification

- Run targeted backend route tests, for example `npm test -- v1ApiKeys`, `npm test -- domains`, or `npm test -- deploy`.
- Run `npm test` for cross-cutting auth/middleware route changes.

## Child DOX Index

- No child DOX files yet.
