# DOX: Web Scripts

## Purpose

- Own web-app automation for seeding, patching dependencies, rotating secrets, performance checks, prompt data, and other app-level maintenance.

## Ownership

- Backend-specific scripts live in `backend/scripts/`.
- Repository-level automation lives in root `scripts/`.

## Local Contracts

- Scripts must fail loudly on missing env/config and must not print secrets.
- Secret rotation scripts must be idempotent or clearly document one-way effects.
- Dependency patch scripts must be tied to installed package versions and should explain why the patch exists.
- `prepare-scalar-bundle.mjs` copies the exact-pinned Scalar standalone browser bundle into the gitignored `public/vendor/scalar/` build artifact directory; run it through `npm run prepare:scalar`.
- Farcaster submission assets are source controlled. `npm run assets:base-builder-farcaster` regenerates the icon and validates the native-resolution browser capture without rescaling it.

## Work Guidance

- Prefer explicit usage text and dry-run support for operational scripts.
- Keep script side effects narrow and documented.

## Verification

- Run the edited script with `--help`, dry-run, or a targeted safe invocation when available.
- Run `git diff --check` for docs-only changes.

## Child DOX Index

- No child DOX files yet.
