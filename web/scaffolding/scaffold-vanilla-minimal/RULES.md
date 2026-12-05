# Rules

<!-- How to write code here (layout, splitting files) is .codebase/CONVENTIONS.md. -->

## Scaffold Invariants

These rules describe the contract this scaffold enforces. The
`codebase:check` script verifies them on every build.

- The project entry is `index.html` at the project root.
- No bundler. No transpile. No `npm install`.
- No `dependencies` or `devDependencies` in `package.json`.
- No `.ts` / `.tsx` source files. `.js` only, with `// @ts-check` for
  JSDoc type-checking.
- Bare imports (`import x from "lodash"`) are forbidden because the
  browser cannot resolve them without a bundler. Use full ESM CDN URLs
  (`https://esm.sh/lodash`) or relative paths (`./helpers.js`).
- `package.json` keeps only the `codebase:check` script and the `dev` static
  file server (`npx serve`) — no `build`, `test`, `lint`, or anything else.

## Hard constraints

- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped.
- **No build step.** Do not add `vite.config.*`, `webpack.config.*`,
  `rollup.config.*`, `esbuild.config.*`. The scaffold check rejects them.
- **No npm dependencies.** `package.json` keeps only `codebase:check`.
  Do not add `dependencies` or `devDependencies`. If you genuinely need an
  external library, use a full ESM CDN URL like `https://esm.sh/<pkg>` in
  an `import` statement — no install required.
- **No TypeScript source.** No `.ts` or `.tsx` files. Use `.js` with
  `// @ts-check` at the top and JSDoc types for editor type feedback. Run
  `npm run codebase:check` for the scaffold's dependency-free verification.
- **No bare imports.** `import x from "lodash"` won't resolve in a browser
  without a bundler. Use `import x from "https://esm.sh/lodash"` instead.
- **Every `var(--x)` must be defined** (or given a fallback); an undefined
  custom property renders as nothing and the scaffold check rejects it.

## Editing

- Editing `index.html` is the job. It is not protected from changes.
- Do not delete `package.json`, `tsconfig.json`, or anything under
  `.codebase/`. The shell tool refuses destructive operations against
  them.

## When to escalate

If the user asks for routing, a design system, multiple pages, persisted
state across reloads, or a framework like React: stop. The wrong scaffold
was picked. Tell the user and recommend `scaffold-vanilla` (for a small SPA
without a framework) or `scaffold-react` (for component-based apps).
