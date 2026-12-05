# DOX: Web App

## Purpose

- Own the primary Codebase SaaS application: Next.js app, Express/WebSocket backend, Convex functions, scaffolding, shared libraries, app tests, and production web runtime.

## Ownership

- `app/` owns Next.js App Router pages, route handlers, and user/admin surfaces.
- `backend/` owns Express, WebSocket streaming, tRPC, agent execution, services, and backend tests.
- `convex/` owns schema, queries, mutations, auth helpers, admin gates, and Convex tests.
- `components/` owns shared React components used across route trees.
- `lib/` owns shared browser/server utilities, auth bridges, hooks, integrations, and app runtime helpers.
- `scaffolding/` owns starter templates copied into generated projects.

## Local Contracts

- Treat authenticated identity as token-bound. Do not trust client-supplied `userId`, `externalId`, `callerExternalId`, project ids, or admin role fields without checking the relevant auth helper.
- Keep backend, Convex, and frontend contracts synchronized when changing APIs or schemas.
- Generated directories such as `.next/`, `backend/dist/`, and dependency folders are not source ownership boundaries.
- Any feature that affects payments, credits, secrets, auth, project ownership, admin actions, or generated-code execution requires security-minded tests or an explicit launch exception.

## Work Guidance

- Use existing scripts from `package.json`: `npm run build`, `npm run lint`, `npm run test:frontend`, `npm run test:convex`, `npm run test:backend`, and targeted Vitest invocations.
- Prefer local route/component patterns over introducing new design systems.
- Keep app UI utilitarian for admin/ops surfaces and workflow-first for builder surfaces.
- When editing tests after auth hardening, prefer central harness helpers over one-off identity mocks.
- Custom lint-rule tests that inspect the filesystem must use isolated fixtures and restore the working directory in `finally`, rather than depend on the current app tool inventory.

## Verification

- Frontend/routes/components: `npm run lint`, `npm run test:frontend`, and `npm run build` when user-facing behavior changes.
- Convex: `npm run test:convex` or targeted `npx vitest run --config convex/vitest.config.ts <file>`.
- Backend: `npm run test:backend` or `cd backend && npm test -- <pattern>`.
- Production build/deploy concerns: run clean `npm ci` in `web/` and, if backend changed, `web/backend/`; then `npm run build` and `cd backend && npm run build:trpc`.

## Child DOX Index

- `app/AGENTS.md` — Next.js route trees and route handlers.
- `backend/AGENTS.md` — Express, WS, tRPC, agent runtime, services, and backend tests.
- `convex/AGENTS.md` — Convex schema/functions/auth/tests.
- `components/AGENTS.md` — shared React components.
- `lib/AGENTS.md` — shared utilities, hooks, auth bridges, and integrations.
- `scaffolding/AGENTS.md` — generated project templates.
- `scripts/AGENTS.md` — web-app automation.
- `cypress/AGENTS.md` — browser/e2e tests.
- `public/AGENTS.md` — static public assets.
- `content/AGENTS.md` — structured content served by the app.
- `styles/AGENTS.md` — global styling assets.
