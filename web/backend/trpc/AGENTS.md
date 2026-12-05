# DOX: Backend tRPC

## Purpose

- Own tRPC server wiring, routers, schemas, and typed backend RPC procedures consumed by the web app.

## Ownership

- Convex data authority and admin role checks live in `../../convex/`.
- Route handlers outside tRPC live in `../routes/`.
- Shared backend services live in `../services/`.

## Local Contracts

- Use `authedProcedure` for user-scoped or admin-scoped procedures.
- Public procedures must return only public data and must not mutate private resources.
- Do not accept caller identity or admin role from input as authority; derive it from context and pass verified identity to Convex when needed.
- Keep router additions reflected in frontend tRPC usage and build/type checks.

## Work Guidance

- Keep schemas in `schemas/` and procedure logic in `routers/`.
- Translate expected domain failures into appropriate `TRPCError` codes without leaking internal details.

## Verification

- Run `npm run build:trpc` from `web/backend`.
- Run targeted backend tests for changed routers and `npm run build` from `web` when frontend tRPC types/usages changed.

## Child DOX Index

- No child DOX files yet.
