# DOX: Convex

## Purpose

- Own Convex schema, queries, mutations, auth configuration, admin modules, data ownership checks, schedules/crons, and Convex tests.

## Ownership

- `admin/` owns role-gated operator functions.
- `tests/` owns `convex-test` suites and auth-aware test harnesses.
- Backend callers must respect Convex auth/ownership contracts rather than bypassing them.

## Local Contracts

- Identity comes from `ctx.auth.getUserIdentity().subject` for user/admin-scoped functions. Do not trust `externalId`, `userId`, or `callerExternalId` args as authority when a token-bound caller is required.
- Admin functions must use `requireAdmin`/`requireFounder` or stricter local checks.
- Owner-scoped mutations must verify row ownership before patch/delete.
- Client-facing deploy-connection reads must derive the owner from `ctx.auth` and must never return stored OAuth tokens.
- Schema changes require matching query/mutation/test updates and frontend/backend contract updates where consumed.
- Routing receipt contract bumps require matching runbook probes; legacy rows without a traffic cohort remain unknown and must never be inferred as organic.
- Pricing seeds are operator actions, not deployment side effects. `modelPricing.seed` accepts `qwenFlashDeployment: "us"` for the US backend endpoint; its default is International. Match the actual endpoint and prefer scoped upserts when preserving admin pricing edits.
- The optional `modelIds` seed scope must resolve completely before writes; unknown IDs fail closed. An absent cache-read price means the fresh-input price, never an assumed 90% discount.
- Internal inference allowances return the same scheduled retail rates used by settlement, including operator overrides and free-model rates. Deploy this contract before the backend's retail reservation checks.
- `credits.quoteBuildCredits` is internal and read-only, bounded to 32 model segments, and reuses settlement's pricing/cache/rounding function. Deploy it before a backend that requests live retail estimates; it must never reserve capacity, debit balances, or edit rate cards.
- `credits.debitCredits` accepts a trusted internal nonnegative safe-integer provider expense override for wholesale accounting only; retail charges remain model-card based and debit keys remain idempotent. Deploy the optional usage-log cache-write field/functions before a backend that sends them.
- Direct inference settlement supplies `credits.debitCredits.usageLog` with a debit key: history, balance and debit receipt commit atomically; a legacy receipt may backfill one missing row without recharging. Deploy this optional argument before the backend sends it.
- Build settlement uses `credits.settleBuildUsage`: at most 32 model segments, their existing idempotency keys, one history row and the build receipt commit together. A failed later segment rolls back the entire batch. Flat image debits also supply their usage row, with an optional delivered-model override. Deploy these contracts before their backend callers.
- Paid subscription checkout calls `credits.upgradePlan` with `checkout` identity. Credit grant, user Stripe linkage, ordering watermark, billing status and the durable `stripeSubscriptionGrants` receipt must commit together. Subscription replays never refill spent credits; deploy the table/function before the backend caller.
- Account-settings billing exposes `monthlyCredits`, `planCredits` and total spendable `creditsRemaining`, including at zero. Reuse credit-service plan defaults so the UI meter agrees with billing without changing balances or prices.

## Work Guidance

- Keep public reads intentionally public and document why if the data could look sensitive.
- Prefer central helpers in `authHelpers.ts` and `admin/auth.ts` over repeated inline auth logic.
- For auth-test migrations, use `tests/auth.helpers.ts` with `testAs`, `testAnon`, or `seedFounder`.

## Verification

- Run targeted Convex tests with `npx vitest run --config convex/vitest.config.ts convex/tests/<file>.test.ts`.
- Run `npm run test:convex` for broad schema/auth/admin changes.

## Child DOX Index

- `admin/AGENTS.md` — role-gated admin functions.
- `tests/AGENTS.md` — Convex test harness and migration rules.
