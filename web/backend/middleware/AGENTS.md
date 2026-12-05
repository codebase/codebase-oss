# DOX: Backend Middleware

## Purpose

- Own Express middleware for auth, rate limits, API keys/scopes, request parsing, and cross-cutting route protection.

## Local Contracts

- Middleware must fail closed for missing/invalid auth on protected routes.
- Rate limiting must be scoped by user/anonymous identity without leaking cross-user state.
- Do not attach unvalidated user identity to requests.
- x402 defaults to $1 for 200 credits; explicit runtime overrides take precedence. The unpaid offer, discovery receipt example, and settled grant must use the same configured amount and network.

## Work Guidance

- Keep middleware composable and testable with mocked requests.
- Update route tests when middleware changes expected status codes or request fields.

## Verification

- Run targeted backend tests for auth, API key, rate limit, and affected route families.

## Child DOX Index

- No child DOX files yet.
