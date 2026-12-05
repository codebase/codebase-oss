# DOX: Convex Admin

## Purpose

- Own role-gated Convex admin functions for abuse, admins, audit, pricing, plans, levers, lifecycle, metrics, users, and operator dashboards.

## Ownership

- Shared role enforcement lives in `auth.ts`.
- Admin UI lives under `web/app/(app)/admin/`.
- Backend/tRPC admin callers must call these functions as the verified user when `ctx.auth` is required.

## Local Contracts

- `callerExternalId` arguments are legacy compatibility only unless a function explicitly documents otherwise; verified identity must come from Convex auth context.
- Founder-only actions must use `requireFounder` or equivalent stricter checks.
- Mutations that change money, credits, pricing, roles, or abuse state must write audit records, attributed via `requireAdminActor`/`requireFounderActor` — never to `args.callerExternalId`.
- Bootstrap founder flows must only allow verified self-promotion while no founder exists.
- Launch-funnel product stages must exclude QA usage. A follow-up is two or more recorded builds for the same user and session; unrelated projects do not count as iteration.

## Work Guidance

- Keep admin errors terse and non-leaky.
- Prefer shared validation helpers for repeated bounds/reason checks.
- Preserve negative-path tests for unauthenticated, non-admin, admin-not-founder, and mismatched identity cases.

## Verification

- Run targeted admin Convex tests.
- Run `npm run test:convex` after changing shared admin auth or schema.

## Child DOX Index

- No child DOX files yet.
