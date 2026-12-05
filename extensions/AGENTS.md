# DOX: Extensions

## Purpose

- Own browser/client extensions that connect external browser surfaces to Codebase.

## Ownership

- Core web runtime lives in `web/`.
- Shared product/security policy lives in root and `.settings/`.

## Local Contracts

- Extensions must not exfiltrate page content, auth cookies, tokens, or user data beyond explicit user intent.
- Keep manifest permissions minimal and explain any broad host permissions.
- Message passing between extension and backend/web surfaces must validate origin and payload shape.

## Work Guidance

- Prefer small, explicit content/background scripts.
- Keep assets lightweight and avoid embedding secrets or environment-specific endpoints.

## Verification

- Run extension build/lint scripts if present.
- Manually inspect manifest permission diffs for any permission expansion.

## Child DOX Index

- No child DOX files yet.
