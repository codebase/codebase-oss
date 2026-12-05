# DOX: Admin App

## Purpose

- Own role-gated operator dashboards for the week-one set (home, users, sessions, pricing, levers, launch, health, moderation, privacy, billing, delivery, funnel, audit) plus the deferred pages listed in `ADMIN_DEFERRED_ROUTES` in `components/AdminShell.tsx`, which stay routable by URL but are hidden from nav.

## Ownership

- Admin UI depends on Convex admin functions and backend/tRPC admin routes. Security rules live closest to those functions, but this UI must not bypass them.
- Shared admin components live in `components/`; route-specific components live under each admin route.

## Local Contracts

- Admin access requires server-side/Convex role enforcement, not just UI gating or passkeys.
- Every admin mutation needs a reason/audit path when the underlying API requires it.
- Never trust `callerExternalId` from the browser as authority; production admin identity must come from verified auth context.
- High-risk surfaces include roles, pricing, credits, plans, and abuse actions.
- Router traffic filters must distinguish organic, QA, and legacy unknown receipts; do not fold unknown rows into organic launch metrics.
- The launch funnel uses consent-gated homepage page views for visits and unique non-QA users for product stages. Treat visit-to-build conversion as directional because analytics consent is optional.

## Work Guidance

- Keep admin screens utilitarian and low-drama: dense tables, clear filters, explicit destructive states, and audit-friendly labels.
- Prefer existing admin styling helpers and route structure.
- Surface backend/Convex errors clearly without exposing secrets or stack traces.

## Verification

- Run targeted frontend tests for changed admin components.
- For admin API contract changes, also run targeted Convex/backend tests for the corresponding admin module.

## Child DOX Index

- No child DOX files yet.
