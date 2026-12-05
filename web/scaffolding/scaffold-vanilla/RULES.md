# Project Rules

<!-- Hard constraints the agent must follow on every build turn. -->
<!-- The agent reads this on every build alongside AGENTS.md / CONTEXT.md. -->
<!-- How to write code here (layout, patterns, verification) is .codebase/CONVENTIONS.md. -->

## Scaffold Invariants

This is a plain HTML/CSS/JS project. No bundler. No emit step. No runtime
TypeScript transpilation. But **every JS module is TypeScript-checked**
through JSDoc annotations + `tsconfig.json` (`checkJs: true`, `noEmit: true`).

The validator checks that these files exist on disk. It does NOT check
their contents — you can edit any file as long as the ones below stay
present.

- `tsconfig.json`

`RULES.md` is always enforced by the validator. `index.html` and
`src/main.js` are intentionally **not** listed because they're the
primary entry points you rewrite on every build — routing, page mounts,
`<link>` / `<script>` additions. Guarding them produced false positives
with zero safety upside.

## No-Build / Typed-JS Invariants (strict)

- **Native ES modules only.** Scripts are loaded via `<script type="module">`
  so `import`/`export` work directly in the browser.
- **JS files stay `.js`** — they run in the browser without any transpile.
- **Every module starts with `// @ts-check`** and uses JSDoc types for
  every exported function: `@param {Type}`, `@returns {Type}`, `@typedef`.
  This provides editor type feedback without a build step. Run
  `npm run codebase:check` for the scaffold's dependency-free verification.
- **No `.ts` / `.tsx` files.** If you need richer types, extend the JSDoc
  typedefs or add a `.d.ts` ambient declaration file — do not introduce a
  transpile step. The existing `package.json` is only the Codebase advisory
  check harness plus a `dev` static file server; do not add dependencies,
  build scripts, or package manager workflow.
- **No JSX, no bundler.** `vite.config.*`, `esbuild`, `rollup` are all forbidden.
- **CDN is OK** for third-party libraries — load via a `<link>` or
  `<script>` tag (or `import '…/dep.esm.js'` from an ESM CDN like
  esm.sh / esm.run).
- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.
- **Every `#/route` link must be registered** in `appConfig.pages` (exact,
  `/items/:id`-style, or a registered parent); the router renders "Not found"
  for anything else and the scaffold check rejects it.
- **Every `var(--x)` must be defined** in `styles/tokens.css` (or given a
  fallback); an undefined custom property renders as nothing.

## Framework Gotchas

Concrete anti-patterns that have caused real build failures on this scaffold.
Each item here represents an incident — not theoretical advice.

- **`el()` string children are text, not HTML.** Passing `'<svg ...>'` as the
  third argument renders the SVG source visibly in the page. For trusted static
  icon markup, use `el('span', { html: '<svg ...>...</svg>' })`, or construct SVG
  DOM nodes. Keep user-controlled content as text children; never pass it through
  `html`. The scaffold check rejects raw SVG strings outside an explicit HTML
  sink so this failure cannot reach preview again.

- **Section/component builders must return a DOM Node.** Helpers used inside a
  page, such as `buildPricing()` or `buildFaq()`, must return the section they
  create. Only the top-level route `render(container)` may return an event
  cleanup callback. Passing a cleanup function to `el()` or `mount()` throws a
  clear runtime error so preview QA can repair the missing section.

- **Spread child arrays into native DOM collection methods.** The scaffold's
  `el()` and `mount()` helpers flatten nested child arrays, but native
  `replaceChildren()` and `append()` do not. Use `list.replaceChildren(...rows)`
  or `list.append(...rows)`, never pass `rows` as one child; otherwise the page
  renders text such as `[object HTMLElement]` instead of the intended nodes.
  These native methods also stringify direct `null` and `undefined` arguments:
  filter absent conditional children before spreading the final Node array.

- **`store.subscribe()` runs the listener immediately.** `createStore()` calls
  the subscriber synchronously, inside `subscribe()`, so the page paints without
  an extra init call. Create every element and handler the subscriber uses
  first, make `subscribe` the last statement of `render(container)`, and return
  the unsubscribe as the disposer — exactly as `src/pages/counter.js` does.
  Subscribing at the top of `render()` crashes the first paint: a `const`
  handler declared below it throws `Cannot access 'x' before initialization`,
  and a `let` element assigned below it is still `undefined` when the
  subscriber calls `replaceChildren()` on it. The store catches the error and
  logs `Store subscriber failed`, so the page silently renders empty.

- **Do NOT add dependencies or build scripts to `package.json`.** This
  scaffold is "no-build" by design. The package file exists only so
  `npm run codebase:check` can give advisory scaffold feedback and
  `npm run dev` can serve the static files locally.
- **Do NOT use bare imports.** `import 'lodash'` won't resolve in the
  browser. Use relative paths (`./foo.js`) or full URLs from an ESM CDN
  (`https://esm.sh/lodash`). The browser is the runtime — there's no
  resolver behind it.
- **Do NOT add `.ts` / `.tsx` / JSX files.** Type safety comes from
  JSDoc + `tsconfig.json` (`checkJs: true`, `noEmit: true`). Adding TS
  files with no transpiler in front means they never run.
- **Do NOT remove `// @ts-check`** from any module — it's the pragma
  that opts the file into the JSDoc-typed seam. Without it, type errors
  go silent.
- **Do NOT switch to history-mode routing.** Browser history requires
  server-side rewrites (so `/foo` falls through to `index.html`); the
  preview server doesn't do that. Stay on hash routing (`#/my-page`)
  unless you're shipping with a real proxy.
- **Do NOT parse query parameters from `ctx.path`.** The router strips the
  query before route lookup. Use the provided `ctx.query` `URLSearchParams`.
- **Do NOT add Vite, Webpack, esbuild, or any bundler.** All of these
  conflict with the no-build assumption. The scaffold's entire point is
  staying buildless.
- **Do NOT collapse the layout into root-level `index.html` + `style.css`
  + `script.js` (+ `assets/`, `fonts/`).** This is the textbook flat-trio
  layout from training data, and rebuilding it on top of this scaffold
  drops every wired primitive — the hash router (`src/router.js`), the
  reactive store (`src/store.js`), the theme toggle (`src/theme.js`), the
  toast helper (`src/toast.js`), and the design tokens (`styles/tokens.css`).
  Every reimplementation has shipped with bugs the existing modules
  already handle. Add new pages under `src/pages/`, new component styles
  in `styles/components.css`, page styles in `styles/app.css`, new modules
  in `src/`. Do not create root-level `script.js` or `style.css`.
- **Do NOT rename `index.html`, `src/main.js`, or the `styles/` directory.**
- Keep mobile layouts healthy: no horizontal scroll and no hover-only critical
  actions. The browser stage fails a page that is wider than a 375px phone.
