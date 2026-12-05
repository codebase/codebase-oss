# DOX: Convex Tests

## Purpose

- Own Convex unit/integration tests and local test harness helpers.

## Ownership

- Production auth helpers live in `../authHelpers.ts` and `../admin/auth.ts`.
- Test-only identity helpers live in `auth.helpers.ts`.

## Local Contracts

- Use `testAs("<externalId>")` for user-scoped tests that need `ctx.auth`.
- Use `seedFounder()` or `seedFounderWithBase()` for admin suites.
- Use `testAnon()` only when asserting anonymous/unauthenticated behavior.
- Legacy `callerExternalId`/`externalId` args may remain when validators require them, but tests must not assume those args authorize the caller.

## Work Guidance

- Migrate stale anonymous `convexTest({ schema })` tests to the central helpers instead of per-file identity mocks.
- After adding identity, inspect remaining failures as possible real behavior drift rather than blindly updating assertions.
- Keep each test file independently runnable.

## Verification

- Run the edited file with `npx vitest run --config convex/vitest.config.ts convex/tests/<file>.test.ts`.
- Run `npm run test:convex` after broad helper/schema/auth changes.

## Child DOX Index

- No child DOX files yet.
