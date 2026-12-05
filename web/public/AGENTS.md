# DOX: Public Assets

## Purpose

- Own static assets served from the web root: icons, manifest assets, service worker assets, OG/media fallbacks, and other public files.

## Local Contracts

- Public files are world-readable. Do not place secrets, private source maps, credentials, customer data, or internal-only docs here.
- Keep manifest/icon/OG references aligned with files on disk.
- Base Builder Farcaster assets must remain an opaque 1024x1024 PNG icon and a 1284x2778 portrait screenshot.
- Use optimized asset sizes and stable filenames when referenced by metadata or tests.

## Work Guidance

- Prefer source-controlled, intentional assets over generated one-offs.
- Update tests that assert public asset coverage when asset references change.

## Verification

- Run relevant public asset tests.
- Run `npm run build` for manifest/metadata/service-worker changes.

## Child DOX Index

- No child DOX files yet.
