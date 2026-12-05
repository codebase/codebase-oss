# DOX: Styles

## Purpose

- Own global style sheets, theme variables, CSS modules shared across the app, and app-wide visual behavior.

## Local Contracts

- Global styles affect the entire app; avoid broad resets or one-off page fixes here unless intentionally app-wide.
- Preserve accessibility: focus states, contrast, text wrapping, reduced motion, and responsive behavior.
- Do not introduce decorative styles that conflict with the product's workflow-first surfaces.

## Work Guidance

- Prefer route/component-local styles for isolated changes.
- Keep global variables named by purpose rather than a single page.

## Verification

- Run `npm run lint` and visually inspect affected pages when global styles change.
- Run `npm run build` for CSS pipeline/config changes.

## Child DOX Index

- No child DOX files yet.
