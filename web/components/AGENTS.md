# DOX: Shared Components

## Purpose

- Own shared React components used across marketing pages, app layouts, auth, projects, gallery, chat, workspace, legal, SEO, and UI primitives.

## Ownership

- Route-specific components should stay under `app/` unless reused.
- Workspace-only shared components may live here only when they are not tightly coupled to route-local state.

## Local Contracts

- Components must not fetch or mutate private data without route/lib-level auth and ownership checks.
- Keep client-only browser APIs behind client components.
- Avoid introducing design styles that conflict with existing Mantine/app conventions.
- Builder model pickers show model names without provider group headings; keep model IDs, order, unavailable states and backend routing intact.
- Credit displays retain an explicit zero balance and recovery actions. Monthly usage uses the plan-credit pool, not purchased top-ups; missing allowances must not invent a percentage.

## Work Guidance

- Prefer small components with explicit props and no hidden global state.
- Keep admin/ops components dense and utilitarian; keep marketing components honest and performant.
- Use existing icon libraries and shared primitives before adding custom SVG/icon systems.

## Verification

- Run targeted component tests or `npm run test:frontend`.
- Run `npm run lint` for component/style changes.

## Child DOX Index

- No child DOX files yet.
