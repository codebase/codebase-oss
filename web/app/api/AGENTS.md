# DOX: Next Route Handlers

## Purpose

- Own Next.js `app/api` route handlers for auth, Convex token/JWKS, chat, model lists, referrals, project secrets, workspace data, and web-only API surfaces.

## Ownership

- Express REST routes live under `web/backend/routes/`.
- tRPC procedures live under `web/backend/trpc/`.
- Convex data authority lives under `web/convex/`.

## Local Contracts

- Route handlers must validate method, input shape, auth/session, ownership, and response cache behavior.
- Never return raw secrets, encrypted secret material, admin keys, provider keys, session tokens, or stack traces.
- Token/JWKS changes must stay aligned with `web/lib/convexAuthToken.ts`, `web/convex/auth.config.ts`, and Convex auth helpers.

## Work Guidance

- Keep route handlers thin; push reusable business rules into `lib/`, `backend/`, or Convex as appropriate.
- Use structured parsing/validation for request bodies and params.

## Verification

- Run targeted frontend/server tests if present.
- Run `npm run build` after changing runtime, dynamic, auth, or server/client boundary behavior.

## Child DOX Index

- No child DOX files yet.
