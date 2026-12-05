# Project Context

> The agent reads this file on every build turn. Keep it tight — every
> sentence becomes context tokens.

## What we're building
The project owner's request (above, when present) defines the product. Start
with a focused browser-based product or utility, not a throwaway static demo.

## Tech decisions already made
- Framework: Vanilla HTML + CSS + native ES modules (no bundler, no TS)
- Routing: hash-based router (`src/router.js`), pages declared in
  `appConfig.pages` in `src/main.js`
- State: tiny reactive store (`src/store.js`)
- Styling: CSS custom properties from `styles/tokens.css` + the component
  classes in `styles/components.css`
- Theme: light + dark, follows the OS until the user toggles; persisted in
  `localStorage` under `theme`
- Page structure: `index.html` shell + `src/pages/*.js`, one module per route

## Decisions already locked
Load-bearing choices — do NOT re-litigate on later turns unless the user
explicitly asks.
- No build step. `package.json` exists only for `npm run codebase:check` and
  `npm run dev`; no dependencies, no bundler, no `.ts` / `.tsx` source. Type
  safety comes from `// @ts-check` + JSDoc + `tsconfig.json`.
- Routing is hash-based. Do not switch to History API until the preview
  sandbox handles SPA rewrites.
- Dependencies load from an ESM CDN (esm.sh / esm.run) when needed; no npm
  dependencies or install workflow.
- Data layer: none wired. Do not add auth, DB, or any backend integration
  without an explicit prompt.

## Design: one file to retheme
`styles/tokens.css` is the single place the look is defined. Change a value
there and every component follows; never hardcode hex/px in pages. The same
palette ships in the React and Next scaffolds.

- Colors (light / dark pairs, every text-on-background pair ≥ 4.5:1):
  `--background`, `--foreground`, `--surface` (cards, panels), `--muted`
  (quiet fills), `--muted-foreground`, `--border`, `--primary` /
  `--primary-foreground`, `--success`, `--warning`, `--danger` (each usable as
  text or as a solid fill under its `-foreground` pair).
- Type: `--font-sans`, `--font-mono`, `--text-xs` … `--text-2xl`,
  `--leading-tight`, `--leading-normal`.
- Space: `--space-1` (0.25rem) … `--space-12` (3rem). Radius: `--radius-sm`
  (4px), `--radius-md` (8px), `--radius-lg` (12px). Shadow: `--shadow-sm/md/lg`.
  Motion: `--dur-fast`, `--dur-normal`, `--ease-out`. Layout: `--sidebar-width`.
- Dark mode is `[data-theme='dark']` plus the OS preference; `base.css`
  already honours `prefers-reduced-motion`.

## What Ships Ready (use, don't re-implement)

These primitives are wired and tested. Reach for them before building
your own — every one already handles the edge cases you'd run into.

| Capability | Module | Signature |
|------------|--------|-----------|
| Pages + nav | `src/main.js` | `appConfig.pages: [{ path, label, load, nav? }]` — one array drives routing and both navigations |
| Hash router | `src/router.js` | `createRouter(routes, { notFound? })` → `{ start(container), go(path) }`; page = `render(container, { path, query, params })` returning an optional disposer |
| Reactive store | `src/store.js` | `createStore(initial)` → `{ state, getState(), set(patch \| fn), subscribe(fn) → unsubscribe }`; `subscribe` fires immediately |
| DOM helpers | `src/dom.js` | `$(sel)`, `$$(sel)`, `on(el, evt, [selector,] fn) → dispose`, `el(tag, props, children)`, `mount(container, content)` |
| Toasts | `src/toast.js` | `toast('Saved')`, `toast('Bad', { variant: 'danger' \| 'success' \| 'warning', duration })` |
| localStorage | `src/storage.js` | `storage.get(key, fallback)`, `storage.set(key, val, { ttl? })`, `storage.remove(key)`, `storage.clear()` |
| Theme toggle | `src/theme.js` | `initTheme()` — wired to `#theme-toggle`, writes `<html data-theme>` |
| App shell | `src/app-shell.js` | `initAppShell(appConfig)` — brand, title, meta description, desktop + mobile nav, active link |

Component classes in `styles/components.css` (HTML + class, no JS):

- Chrome: `.site-header`, `.site-header__brand`, `.site-header__nav`,
  `.mobile-nav`, `.page` (960px container), `.page-header` +
  `__meta` / `__actions`
- Buttons: `.btn` (primary), `.btn--outline`, `.btn--ghost`, `.btn--danger`,
  `.btn--success`; sizes `.btn--sm`, `.btn--icon`
- Forms: `.field`, `.label`, `.input`, `.select`, `.textarea`, `.checkbox`
  (wrap `<label class="checkbox"><input type="checkbox"> Text</label>`), `.hint`
- Surfaces: `.card` (+ `--compact`, `__header`, `__title`, `__body`),
  `.stat` + `__label` / `__value` / `__delta` (`--up`, `--down`),
  `.badge` (+ `--primary`, `--success`, `--warning`, `--danger`)
- Data: `.table-wrap > table.table` (scrolls inside its wrapper on narrow
  screens; `.is-numeric` right-aligns a column)
- Navigation: `.tabs > button.tab` (`.is-active` or `aria-selected`),
  `.layout-sidebar > .sidebar > .sidebar__link` (stacks under 860px)
- Layout: `.stack` (+ `--sm`), `.row`, `.grid`, `.grid-2`, `.grid-3`
  (one column under 640px)
- Feedback: `.toast-stack`, `.toast` (+ `--success/--danger/--warning`),
  `.modal-backdrop > .modal`, `.empty-state`
- Landing: `.hero`, `.hero__eyebrow`, `.hero__title`, `.hero__subtitle` (in
  `styles/app.css`)

**Adding a page:** create `src/pages/<name>.js` exporting a default
`render(container, ctx)` function, then add one `{ path, label, load }` entry
to `appConfig.pages` in `src/main.js`. That single entry drives routing plus
both desktop and mobile navigation. Detail/edit routes may use parameter
segments such as `/cases/:id`; set `nav: false` so they route without
appearing in primary navigation, then read the decoded value from
`ctx.params.id`. Hash query parameters arrive as `ctx.query`
(`URLSearchParams`).

**State that outlives a page:** create a store at module scope under
`src/`. Subscribe inside render functions; return the unsubscribe as the
page's disposer so navigation cleans it up.

**State that survives reload:** connect mutations to `storage.set` explicitly,
usually with one store subscription (see `src/pages/home.js`). Declaring a
`persist()` helper without calling or subscribing it does not save anything;
verify a non-default record after a full reload.

**Section builders:** helpers such as `buildPricing()` and `buildFaq()` return
the DOM Node they create. Keep their event disposers in the route-level
`render(container)` function; never mount a cleanup callback as page content.

## Starter pages (replace, don't keep)
`src/pages/home.js` (overview: stat tiles + filterable table), `counter.js`
(store + storage + toast) and `settings.js` (form controls) exist to show the
primitives working. The build replaces them and the `appConfig` name, title
and description with the requested product; the untouched overview on `/`
fails the build gate.

## Quality bar
- Mobile usability is required
- Non-trivial logic should be testable and usually tested via the existing typed-JS setup
- Avoid generic boilerplate copy and throwaway demo behavior

## Audience
Default audience: users who want a fast, simple interface with minimal friction
and no unnecessary installation or framework overhead.

## Non-goals
- No TypeScript, no JSX, no bundler, no npm dependencies or build scripts
- No server-side rendering — all rendering happens in the browser
- Do not add auth, billing, backend persistence, or a build step unless the
  prompt explicitly requires those capabilities
