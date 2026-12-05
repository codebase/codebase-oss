# DOX: Tauri

## Purpose

- Own native wrapper, Tauri configuration, Rust-side code, and packaging assets for desktop/mobile app builds.

## Ownership

- Web UI/runtime behavior remains owned by `web/`.
- Native permissions, signing, and packaging concerns are owned here.

## Local Contracts

- Keep native capabilities, filesystem access, shell access, and network permissions minimal.
- Do not commit signing keys, provisioning profiles, or platform credentials.
- Ensure native bridge APIs validate inputs before delegating to web/runtime behavior.

## Work Guidance

- Keep generated `dist/` assets out of manual source edits.
- Document platform-specific prerequisites when changing build/signing behavior.

## Verification

- Run Tauri/Rust checks when source changes are made.
- Run `git diff --check` for docs/config-only edits.

## Child DOX Index

- No child DOX files yet.
