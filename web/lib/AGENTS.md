# DOX: Web Shared Lib

## Purpose

- Own shared web utilities, hooks, auth bridges, Convex token/JWKS helpers, chat integrations, runtime bridges, security helpers, web3 config, SEO helpers, and server/client support code.

## Ownership

- Backend-only services belong in `web/backend/services/`.
- Convex functions belong in `web/convex/`.
- Route handlers belong in `web/app/api/`.

## Local Contracts

- Keep server-only utilities out of client bundles; do not import Node-only modules into browser paths.
- Cross-runtime contract tests may compare backend exports with web equivalents using a documented, import-local lint exception; production imports remain prohibited.
- Auth token helpers must stay aligned with `web/convex/auth.config.ts` and Convex `ctx.auth` expectations.
- Secret/security helpers must avoid logging or serializing sensitive material.
- First secret saves re-read the immutable canonical key after `ensureProjectKey` before encryption; always wipe discarded local proposals.
- Web3 config must keep active chain/provider assumptions centralized.
- Stale Next chunk recovery must hard-navigate to a cache-busted document; visible recovery controls must remain usable after the automatic reload cooldown fires.

## Work Guidance

- Prefer clear module boundaries: `hooks/` for React hooks, `server/` for server-only helpers, `security/` for validation/sanitization, `web3/` for wallet/chain logic.
- Use structured validation when crossing runtime boundaries.

## Verification

- Run targeted frontend tests in `lib/**`.
- Run `npm run build` for server/client boundary, auth-token, or dynamic import changes.

## Child DOX Index

- No child DOX files yet.
