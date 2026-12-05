# DOX: Content

## Purpose

- Own structured app content consumed by marketing, docs, prompts, templates, or app pages.

## Local Contracts

- Do not fabricate testimonials, metrics, partnerships, benchmarks, or unsupported product claims.
- Keep slugs, route references, and asset references valid.
- Content that drives generated user-facing pages should be reviewed for security-sensitive links or embedded HTML.

## Work Guidance

- Prefer structured data with explicit fields over prose blobs when content is consumed programmatically.
- Keep locale/content variants synchronized when relevant.

## Verification

- Run content-related tests if present and `git diff --check`.
- Run `npm run build` when route generation or metadata depends on changed content.

## Child DOX Index

- No child DOX files yet.
