# Local ESLint Rules

Architectural guardrails that live as AST rules rather than PR-review
conventions. Each rule enforces a convention previously documented only
in `CLAUDE.md` or `.settings/standards/purity.md`.

See `.settings/features/feature-custom-eslint-rules.md` for the full design spec
and the motivating incidents behind each rule.

## Shipped rules

| Rule | Scope | What it catches |
|---|---|---|
| `local/no-bare-fetch-in-agent` | `backend/agent/**` | Bare `fetch()` calls outside the streaming-provider allowlist. Forces new code through `backend/lib/fetchWithRetry.js` (planned) so retry + timeout + idle detection stay consistent. |
| `local/no-direct-generated-projects-write` | everywhere except `services/projectService.js`, `services/buildSandbox.js`, `services/nodeModulesCache.js` | `fs.writeFile*` whose path literal contains `generated-projects/`. Routes writes through the project service so permissions, snapshot hydration, and cleanup stay consistent. |
| `local/require-tool-registration` | `backend/agent/tools/**` | Default-exported tools whose name is not referenced anywhere in `backend/agent/toolHandlers.js`. Catches silent dead-code from forgetting to wire a new tool into the registry. |

## Running the rule tests

```bash
npm run test:eslint-rules
```

Each rule ships a sibling `.test.js` file that uses ESLint's
`RuleTester`. Tests are plain Node scripts that exit non-zero on
failure.

## Adding a new rule in 5 minutes

1. **Copy a rule file.** Pick the closest existing rule and copy it to
   `web/eslint-rules/my-new-rule.js`. Update the `meta.messages` and
   `create()` body.

2. **Write a test.** Copy the sibling `.test.js`. Add at least one
   `valid` and one `invalid` case. The `filename` field matters — most
   rules scope themselves by path.

3. **Register in `index.js`.** Add an import and a key under
   `plugin.rules`.

4. **Turn it on in `eslint.config.mjs`.** Add
   `'local/my-new-rule': 'error'` to the custom-local-rules block near
   the bottom. For file-scoped rules, create a new config block with a
   `files:` glob.

5. **Run `npm run lint` and `npm run test:eslint-rules`.** Triage any
   existing violations by either fixing the file, adding to the rule's
   inline allowlist, or using
   `// eslint-disable-next-line local/my-new-rule -- <reason>` for
   one-off legitimate cases.

## Design rules of thumb

- **Allowlist, don't remove.** If an existing file legitimately needs
  the banned pattern (streaming providers need native `fetch` for
  `ReadableStream`), hard-code the filename in the rule body rather
  than weakening the rule.
- **Fail open on I/O.** Rules that read another file at lint time
  (`require-tool-registration`) should return `{}` on read failure
  instead of crashing the lint run.
- **Cheap visitors only.** Every rule here is O(AST nodes). Don't
  reach for project-wide analysis — use a separate CI script for that.
- **Motivation before implementation.** Each rule must point at a real
  incident or a pattern already in `CLAUDE.md`. Don't add rules
  speculatively.
