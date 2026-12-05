# DOX: Cypress

## Purpose

- Own browser/e2e tests for user flows, accessibility checks, and real-stack smoke coverage.

## Ownership

- Unit/component tests live near source files.
- Backend/Convex tests live under their owning folders.

## Local Contracts

- Tests must avoid using real production credentials or destructive production endpoints.
- Real-stack tests must be clearly marked and gated by environment variables.
- Accessibility checks should cover critical marketing, auth, checkout, workspace, and admin paths when those flows change.

## Work Guidance

- Prefer stable selectors and user-visible interactions over brittle DOM structure assertions.
- Keep fixtures small and deterministic.
- The default CI stack has no live Convex database. Workspace interaction specs use `support/emptyWorkspaceConvex.ts` for read-only empty-account queries; real builds and persistence require the separately gated real-stack specs.
- Desktop workspace specs exercise main tools and the independently collapsed activity dock; the Advanced drawer is a compact-layout contract and needs an explicit mobile viewport. Accessibility checks cover both collapsed and expanded activity.

## Verification

- Run `npm run cypress:run` or targeted Cypress specs.
- For real-stack specs, use `npm run cypress:run:realstack` only when the required stack is configured.

## Child DOX Index

- No child DOX files yet.
