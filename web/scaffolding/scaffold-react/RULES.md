# Project Rules

<!-- Define coding standards and constraints the AI should follow. -->
<!-- The agent reads this on every build alongside AGENTS.md. -->
<!-- How to write code here (patterns, verification) is .codebase/CONVENTIONS.md. -->

## Scaffold Invariants

The validator checks that these files **exist on disk** after every build.
It does NOT check their contents — you are free to edit any of them,
including `src/App.tsx` and `src/main.tsx`. The check exists so you don't
accidentally delete the scaffold's wiring.

`RULES.md` is always enforced by the validator, even if you remove the
line for it below.

- index.html
- vite.config.ts
- tsconfig.json
- tsconfig.node.json
- package.json
- src/main.tsx
- src/App.tsx

## Hard rules

- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped — an untouched `src/App.tsx` fails the
  build gate.
- Set the tab title in `index.html`, the favicon in `public/favicon.svg` and
  the header name (`APP_NAME`) in `src/App.tsx`; all three are editable and a
  user sees all three.
- **Every `var(--x)` must be defined** in `src/index.css` (or given a
  fallback); an undefined custom property renders as nothing and the scaffold
  check rejects it.
- Do not create horizontal scroll or hover-only critical actions on mobile;
  the browser stage fails a page wider than a 375px phone.

## Framework Gotchas

Concrete anti-patterns from real incidents on this scaffold. Each item
corresponds to a class of build failure the validator has caught.

- **This is Vite, NOT Next.js.** No `app/` directory, no `pages/`
  directory. The entry is `src/main.tsx` mounting `<App />` from
  `src/App.tsx`. Adding `app/page.tsx` produces orphan files that nothing
  imports.
- **No Server Components.** Vite is a client bundler. Everything you write
  is client code. Using React 19 RSC features (async components, `use()`
  on promises) won't work — no server runtime to suspend.
- **Do NOT add `next/image`, `next/link`, `next/router`, `next/font`, or
  any `next/*` import.** Wrong framework. Use `<img>` (or a Vite-friendly
  image lib), `<a>` / `react-router-dom`, browser fonts.
- **Do NOT reference `dist/` paths from source files.** Vite hashes
  built asset filenames at build time. `index.html` should reference
  `/src/main.tsx`; the build emits `dist/index.html` with the hashed
  asset names automatically. Hardcoding `/dist/...` in the source
  produces a stale-cache 404 after build.
- **Do NOT add a second bundler.** No webpack config, no rollup config,
  no esbuild scripts beyond what Vite owns. Vite is the build.
- **No router ships with the scaffold.** If you add one, install exactly
  one (declare it in `package.json`) and use hash routing; a half-removed
  `react-router-dom` next to a half-installed `@tanstack/router` is a known
  build-break. Previews run below `/preview/<projectId>/`, so a
  `BrowserRouter` without a `basename` renders every route blank — the
  scaffold check rejects it. With TanStack code-based routes, `path: "/"`
  is an index route that must not own child pages — put a persistent
  `<Outlet />` shell on a route with an `id` and attach pages beneath it.
- **Do NOT collapse the layout into root-level `index.html` + `style.css`
  + `script.js`.** The textbook flat-trio is wrong here: this is Vite +
  React + TypeScript. The entry is `src/main.tsx` mounting `<App />`;
  styles are Tailwind classes + CSS in `src/`. Files like `style.css` or
  `script.js` at the project root are orphan files Vite never bundles —
  the preview keeps loading the original scaffold and your code never
  runs. Edit `src/App.tsx`, add components under `src/components/`, and
  put global CSS in `src/index.css`.
- **Do NOT repair browser QA by editing `dist/`.** The platform serves `dist/`
  after a build, but `dist/` is generated output. If browser QA names contrast
  failures, search the corresponding source components/classes and rebuild.
- **This is Tailwind v4** — CSS-first, tokens in `src/index.css` via
  `@theme`. A v3-style `tailwind.config.js` silently does nothing.
- Do not delete the scaffold-invariant files listed above.
