# DOX: Repository Scripts

## Purpose

- Own repository-level automation that is not specific to the web app backend, frontend, Convex functions, or deployment manifests.

## Ownership

- App-specific scripts under `web/scripts/` are owned by `web/AGENTS.md`.
- Backend scripts under `web/backend/scripts/` are owned by `web/backend/AGENTS.md`.

## Local Contracts

- Scripts must be safe to run from a clean checkout and should fail loudly on missing prerequisites.
- Do not make scripts depend on uncommitted local state unless the script name and help text make that explicit.
- Never print secrets.

## Work Guidance

- Prefer idempotent scripts with clear usage text.
- Keep destructive actions behind explicit flags or confirmations.

## Verification

- Run `bash -n` for shell scripts and a dry-run/help command when available.
- Run `git diff --check` for docs-only script metadata changes.

## Child DOX Index

- No child DOX files yet.
