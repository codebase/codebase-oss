# DOX: Docs

## Purpose

- Own longer-form reference, benchmark, go-to-market, plan, and runbook material outside the runtime app.

## Ownership

- Runtime contracts belong in `web/AGENTS.md` or deeper app docs.
- Source-of-truth operational steps that operators must execute should live in `.settings/runbooks/` unless this folder is explicitly the public/reference surface.

## Local Contracts

- Do not publish fabricated testimonials, metrics, customer claims, or benchmarks.
- Keep docs aligned with current product behavior and deployment reality.
- Link to source files or commands when a doc makes a technical claim.

## Work Guidance

- Favor short, navigable pages with explicit owners and update triggers.
- Remove stale content instead of leaving historical caveats unless the history is required for users.

## Verification

- Run `git diff --check` for docs-only edits.
- For benchmark docs, verify referenced result files exist under `docs/benchmarks/` or the benchmark source folder.

## Child DOX Index

- No child DOX files yet.
