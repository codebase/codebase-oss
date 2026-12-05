# Vanilla scaffold

Zero build step. No bundler, no TypeScript, no dependencies, no
`node_modules`. Pure HTML, CSS, and native ES modules that run directly
in the browser. The tiny `package.json` exists only for
`npm run codebase:check` and `npm run dev`.

## Quick start

```bash
npm run codebase:check

# Any static file server works. Pick one:
npm run dev            # npx serve on :5173
python3 -m http.server 8000
```

## What's here

- **Three starter pages** wired through a hash-based router: an overview
  (stat tiles + filterable table), a counter (store + storage + toast) and a
  settings form. They show the primitives working and are meant to be
  replaced by the product.
- **Design tokens** in `styles/tokens.css` with light + dark mode that
  follows the OS until the user toggles. One file rethemes the app; the same
  palette ships in the React and Next scaffolds.
- **A small kit of JS modules** for routing, state, DOM helpers, toasts,
  storage, theme and the app shell — each under 150 lines.
- **Component classes** in `styles/components.css`: buttons, form controls,
  cards, badges, stat tiles, tables, tabs, sidebar layout, modals, toasts.

## Structure

```
index.html
styles/        tokens.css, base.css, components.css, app.css
src/           main.js, app-shell.js, router.js, store.js, dom.js, toast.js, storage.js, theme.js
src/pages/     home.js, counter.js, settings.js
assets/        favicon.svg
```

## Extending it

1. **New page:** drop `src/pages/whatever.js` exporting
   `default function render(container, ctx)`, then add
   `{ path: '/whatever', label: 'Whatever', load: () => import('./pages/whatever.js') }`
   to `appConfig.pages` in `src/main.js`. That one entry drives routing and
   both navigations.
2. **Shared state:** `createStore({...})` in a module under `src/`, imported
   by whichever pages need it; persist with one `storage.set` subscription.
3. **Third-party libs:** import from an ESM CDN, e.g.
   `import confetti from 'https://esm.sh/canvas-confetti'`.

## Branding

Starter copy is neutral on purpose. A generated app is never branded with the
platform's name; the build gives it the user's brand or a short, fitting
product name of its own.

## Why no framework?

- Instant reload. No install, no compile, no HMR quirks.
- The whole kit is ~600 lines of JS you can read in 10 minutes.
- When the browser updates, you get the new features — there's no
  build step blocking you.
