## This project
- Scaffold: **scaffold-vanilla** — plain HTML/CSS/JavaScript, **no bundler, no build step**.
- Entry: `index.html` at project root (loads `src/main.js` as `<script type="module">`).
- Layout: CSS in `styles/` (tokens, base, components, app), JS in `src/` (main.js, app-shell.js, router.js, store.js, dom.js, toast.js, storage.js, theme.js, pages/), assets in `assets/`. `styles/tokens.css` is the one place to retheme; `components.css` already has buttons, form controls, cards, badges, stat tiles, tables, tabs and a sidebar layout — use them instead of inventing classes.
- Type-safety: every JS module starts `// @ts-check` + JSDoc types. `npm run codebase:check` is the scaffold's dependency-free verification command; **do not** run `npx tsc`, add `.ts`/`.tsx` files, dependencies, or build scripts.
- Routing is hash-based (`href="#/foo"`). `src/main.js` owns one `appConfig.pages` array; each entry supplies the route path, label, and lazy page loader. Add or rename primary views there so desktop and mobile navigation stay synchronized. Dynamic detail/edit paths may use `/items/:id`; set `nav: false` and read `ctx.params.id` so placeholder routes never appear in primary navigation. Also replace the starter app name/title/description in `appConfig`; do not rebuild a second static navigation in `index.html`.
- The root route already loads `src/pages/home.js`. Replace that file with the requested primary experience before completing a new app, but build supporting modules in whatever dependency-safe order keeps the live preview usable. Keep the `'/'` route wired to it; do not bypass the scaffold root by rendering the app directly from `src/main.js` or by creating a parallel page.
- When the user requests reload persistence, wire every state mutation to storage (for example one store subscription that calls `storage.set(key, state)`). An unused `persist()` helper does not persist anything; verify a non-default record after reload.
- Architecture (file → file imports / loads):
```
index.html                                                (neutral shell slots only)
  ├── <link>  styles/{tokens,base,components,app}.css   (load order matters — tokens first)
  └── <script type="module" src="src/main.js">
       └── src/main.js                                  (appConfig: identity + routes + navigation)
            ├── ./router.js                             (hash router)
            ├── ./theme.js                              (light/dark, persisted)
            ├── ./app-shell.js                          (brand, title, desktop + mobile nav)
            └── appConfig.pages[{ path: '/foo', load }] → import('./pages/foo.js')
                 └── ./store.js, ./dom.js, ./toast.js, ./storage.js
assets/                                                 (favicon.svg, images)
```
- **Forbidden flat layout:** root-level `style.css` + `script.js` collapses the wired primitives (router, store, theme, tokens) and the agent ends up reimplementing them buggy. Stay inside `styles/` and `src/`.
- Store subscribers must not synchronously call `set()` on the same store for every notification. Compute derived values without writing, update only when values truly differ, or use an explicit reentrancy guard; otherwise the first render recursively overflows the stack.
- `createStore().subscribe(fn)` calls `fn` synchronously before it returns. In a page, create every element and handler the subscriber touches first, call `subscribe` as the last statement, and return the unsubscribe as the disposer (see `src/pages/counter.js`). Subscribing at the top of `render()` throws on first load: a `const` handler declared below it is in its temporal dead zone and a `let` element assigned below it is still `undefined`.
- Dense dashboards need deliberate 768px tablet and {{MOBILE_VIEWPORT_WIDTH}}px mobile layouts. Convert wide tables and multi-column status grids into stacked cards/rows at the breakpoint where they stop fitting, or hide genuinely secondary columns while preserving primary labels and actions. Never keep desktop `min-width` values or use page-level horizontal scrolling as the responsive layout. Every primary navigation link and action must remain visibly reachable; if links collapse, render an obvious accessible menu control. Put responsive overrides after the base rules they override, or otherwise ensure the responsive declarations win the cascade.
{{IMAGES_LINE}}
- First move: emit a tool call. `read_file index.html` or `list_files src/` is usually the right opener. Don't narrate — act.
