# Conventions — scaffold-vanilla

<!-- How to write code in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## File Structure

```
index.html               -- entry page, loads src/main.js as module
styles/
  tokens.css             -- design tokens (colors, spacing, typography, radius)
  base.css               -- resets + element defaults + reduced motion
  components.css         -- buttons, form controls, cards, badges, stat tiles,
                            tables, tabs, sidebar layout, modals, toasts
  app.css                -- page-specific styles
src/
  main.js                -- boot entry (appConfig: identity + pages)
  app-shell.js           -- brand, title, desktop + mobile nav from appConfig
  router.js              -- hash-based router
  store.js               -- reactive store (subscribe/set)
  dom.js                 -- $, $$, on, el, mount helpers
  toast.js               -- toast helper
  storage.js             -- localStorage wrapper (JSON + TTL)
  theme.js               -- dark/light toggle (persisted)
  pages/
    home.js              -- starter overview (stat tiles + table + store)
    counter.js           -- store + storage + toast example
    settings.js          -- form controls example
assets/
  favicon.svg
```

## Coding Standards

- Keep the file layout above. Add new pages under `src/pages/` and wire each one
  through a `{ path, label, load }` entry in `appConfig.pages` in `src/main.js`.
  That array is the single source for routing and both navigation surfaces.
- Use the design tokens in `styles/tokens.css` — do not hardcode hex/px values
  in components. Hardcoded values fork the design system silently and produce
  drift.
- Prefer the component classes in `components.css` (`.btn`, `.card`, `.input`,
  `.select`, `.textarea`, `.checkbox`, `.badge`, `.stat`, `.table`, `.tabs`,
  `.layout-sidebar`, `.stack`, `.grid`; the full list is in CONTEXT.md). Only
  add new component CSS when an existing class can't express what you need.
- Routes are hash-based (`href="#/my-page"`). History API routes require
  server-side rewrites the preview doesn't do.
- Detail/edit routes may use parameter segments such as `/cases/:id`. Set
  `nav: false` on those descriptors and read decoded values from
  `ctx.params.id`; do not expose placeholder URLs in primary navigation.
- Route pages receive `{ path, query, params }`. `path` never includes `?`;
  read hash query parameters from `query`, for example `ctx.query.get('id')`.
  Never try to recover them with `ctx.path.split('?')`.
- Keep modules focused: routing in `router.js`, state in stores, rendering in pages/components.
- New non-trivial logic should usually come with tests or a type-checkable seam.
- Keep accessibility basics intact: semantic HTML, visible focus states, labels
  for icon-only actions, and sufficient contrast.

## Verification

- Run `npm run codebase:check` for fast scaffold-specific guardrail feedback.
- Run `npm run codebase:check` after meaningful JS changes. This scaffold has no
  dependencies, so do not run `npx tsc` or add TypeScript just for verification.
- If you use a local static server or browser smoke check, mention the result briefly.
- If you skip verification, state why in the final response.

## Patterns to Follow

- **Adding a page:** create `src/pages/my-page.js` default-exporting a
  `render(container)` function; add `{ path: '/my-page', label: 'My page', load:
  () => import('./pages/my-page.js') }` to `appConfig.pages` in `src/main.js`.
  For a hidden detail route, use `{ path: '/my-page/:id', label: 'Detail',
  nav: false, load: ... }` and read `ctx.params.id`.
  Do not create a second static navigation in `index.html`.
- **State that outlives a page:** create a store (`createStore({ ... })`) at
  module scope in a file under `src/`. Subscribe inside render functions;
  return the unsubscribe as the page's disposer so navigation cleans it up.
- **Talking to a backend:** `fetch('/api/...')` with standard `await response.json()`.
  Surface errors via `toast(msg, { variant: 'danger' })`.
- **Boundary validation:** sanitize and validate user input before storing or rendering it.

## Things to Avoid

- Do not hardcode secrets, analytics, or tracking behavior.
- Do not use `eval`, `Function`, or framework-style build assumptions.
- Do not add a build step, package manager workflow, auth, payments, or backend
  persistence unless the prompt clearly requires them.
- Do not add large dependencies when native browser APIs or a small helper are enough.
