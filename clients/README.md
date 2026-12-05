# API clients

Generated clients for the Codebase public API (code-api-109). Everything
here derives from one source of truth: `web/backend/lib/openapi.js`, the
same spec served at `GET /api-docs/json` — so the docs page and the
clients can never disagree.

## Generate

```bash
node clients/generate.mjs              # spec + typescript + swift + kotlin
node clients/generate.mjs typescript   # one target
```

| Target | Generator | Output | Notes |
|---|---|---|---|
| `spec` | `web/backend/scripts/export-openapi.mjs` | `clients/openapi.json` | OpenAPI 3.1, 76 paths |
| `typescript` | `@hey-api/openapi-ts` | `clients/typescript/` | fetch-based, tree-shakeable, typechecks clean |
| `swift` | `openapi-generator` (swift5) | `clients/swift/` | URLSession; needs a JRE |
| `kotlin` | `openapi-generator` (kotlin) | `clients/kotlin/` | okhttp4; needs a JRE |

Generated output is **not committed** — it is reproducible from the spec
and would dwarf reviewable diffs. Regenerate after API changes; package
publishing (npm / SPM / Maven) happens from CI with release credentials.

## Auth

All clients authenticate with either an API key (`Authorization: Bearer
cb_...`, created at `/settings/api-keys`) or an OAuth 2.0 bearer token
(auth-code + PKCE, refresh, and RFC 8628 device-code grants). See
`/api-docs` for scopes per endpoint.
