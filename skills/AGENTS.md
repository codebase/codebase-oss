# DOX: Skills

## Purpose

- Own skill packages and skill metadata consumed by the Codebase platform.

## Ownership

- Runtime skill loading in the web app is owned by `web/AGENTS.md` and relevant backend/lib child docs.
- Keep generated or vendored skill artifacts distinct from source skill definitions.

## Local Contracts

- Skill instructions must be specific, executable, and scoped to the capability they provide.
- Do not add broad behavioral rules that belong in root or app-level AGENTS files.
- Avoid claims about tool availability unless the corresponding runtime integration exists.

## Work Guidance

- Prefer small, composable skill docs over monolithic catch-all skills.
- Include verification or examples when a skill has nontrivial file formats or workflows.

## Verification

- Run `git diff --check`.
- If a skill package has its own tests or validator, run that validator before handoff.

## Child DOX Index

- No child DOX files yet.
