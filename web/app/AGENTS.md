# DOX: Next.js App

## Purpose

- Own Next.js App Router pages, layouts, route handlers, server/client boundaries, marketing pages, workspace routes, admin routes, and API routes implemented in `app/`.

## Ownership

- `(app)/workspace/` owns the authenticated builder workspace UI and live build experience.
- `(app)/admin/` owns operator dashboards and role-gated admin surfaces.
- `api/` owns Next.js route handlers that must run in the web runtime rather than Express.
- Marketing/public pages live directly under `app/` or `(app)/` and should stay fast, accessible, and crawlable.

## Local Contracts

- Mark client components explicitly with `"use client"` only when they need browser state/effects.
- Do not expose server secrets through `NEXT_PUBLIC_*`, client props, or serialized route responses.
- App route handlers must verify auth/ownership before reading or mutating user/project resources.
- Keep NextAuth routes on the Next.js side; do not route `/api/auth/*` to Express.

## Work Guidance

- Prefer route-local components and hooks for page-specific behavior; promote to `components/` or `lib/` only when shared.
- Avoid broad layout churn when editing a single page.
- Keep public and marketing pages honest: no fake metrics, fabricated claims, or unsupported feature promises.
- Keep the Base Builder a standard web app by default. Farcaster SDK behavior must remain dedicated-host or explicit-preview gated, and the manifest route must not claim the primary `codebase.design` host.
- Keep `/api-docs/` as a Next-owned HTML shell. Only `/api-docs/json` and `/api-docs/assets/*` may proxy to Express; the Scalar browser bundle must stay exact-pinned and self-hosted, and rendered cross-origin resource nodes must be removed rather than hidden.

## Verification

- Run `npm run lint` and targeted frontend tests for changed routes.
- Run `npm run build` for server/client boundary changes, route-handler changes, metadata changes, or dynamic import changes.

## Child DOX Index

- `(app)/workspace/AGENTS.md` — builder workspace UI, state, preview, chat, and live build handlers.
- `(app)/admin/AGENTS.md` — admin/operator UI and role-gated flows.
- `api/AGENTS.md` — Next.js route handlers.
