# Project Rules

<!-- Define coding standards and constraints the AI should follow. -->
<!-- The agent reads this on every build alongside AGENTS.md. -->
<!-- How to write code here (patterns, verification) is .codebase/CONVENTIONS.md. -->

## Scaffold Invariants

The validator checks that these files **exist on disk** after every build.
It does NOT check their contents — you are free to edit any of them. The
check exists so you don't accidentally delete the scaffold's wiring.

`RULES.md` is always enforced by the validator, even if you remove the
line for it below.

- next.config.ts
- tsconfig.json
- package.json

## Hard rules

- **Branding:** a generated app is never branded with the platform's name
  (`CodeBase` / `Codebase`). Use the user's brand when given; otherwise invent
  a short, fitting product name. Starter copy is a neutral placeholder and
  must be replaced, never shipped — an untouched `app/page.tsx` fails the
  build gate.
- The app name is `APP_NAME` in `app/layout.tsx`; page titles come from each
  page's `metadata`. Set both to the product — a user sees both.
- **Every `var(--x)` must be defined** in `styles/tailwind.css` (or given a
  fallback); an undefined custom property renders as nothing and the scaffold
  check rejects it.
- Do not ship mobile-hostile layouts, hover-only key actions, or horizontal
  scroll; the browser stage fails a page wider than a 375px phone.

## Framework Gotchas

App Router has specific failure modes that compound when the LLM mixes
in Pages Router habits. Each rule below maps to a real incident on this
scaffold.

- **Do NOT create `app/500.tsx`, `app/404.tsx`, or `app/_error.tsx`.**
  App Router uses `app/error.tsx` (catches render errors) and
  `app/not-found.tsx` (404). The Pages-Router-style names are not
  Next.js special files — at best they become unrouted modules; at
  worst they confuse other tooling.
- **Do NOT add `pages/_app.*`, `pages/_document.*`, or any `pages/`
  directory.** This is App Router only. Mixing both is supported by
  Next.js but creates conflicting layouts and is a known source of
  build inconsistencies for AI-driven builds.
- **Do NOT add `getStaticProps` / `getServerSideProps`.** App Router
  uses async Server Components and route segment config — fetch data
  inside the component or in `generateStaticParams` / `generateMetadata`.
- **Do NOT add `"use client"` to a layout that imports a server-only
  API** (e.g. `cookies()`, `headers()`, DB clients). Server Components
  are the default; only opt into client when interactivity needs it.
- **Use `next/navigation`, NOT `next/router`.** `useRouter()`,
  `usePathname()`, `useSearchParams()` all live under `next/navigation`
  in App Router. Importing from `next/router` throws at runtime.
- **Render-time values must match on the server and in the browser.**
  `Math.random()`, `Date.now()`, `new Date()`, `window`, `localStorage` or
  `document` read during render hydrate to a mismatch or throw on the
  server; move them into `useEffect` or an event handler. The scaffold
  check warns on each one.
- **Images are plain `<img>` tags** with `width`/`height` attributes.
  Generated and placeholder images never go through `next/image` (remote
  hosts need config and the preview has none). If you do use `next/image`
  for a static file under `public/`, it requires explicit `width`/`height`
  or `fill` with a positioned parent — forgetting this is a hard build error.
- **Server Actions need a `"use server"` directive** at the top of the
  file or the function. No directive = they don't get treated as
  actions and fail at submit.
- **Do NOT check env vars at the top level of a route file.** Module
  evaluation runs during `next build`; a top-level `if (!process.env.X)
  throw` crashes the build. Always check inside the request handler.
- **Font assets:** do **not** use `next/font/google` in generated projects.
  The preview sandbox runs without outbound network access, so `next/font/google`
  can fail the dev server before the iframe loads. Use CSS font-family tokens
  with strong fallbacks, or `next/font/local` only when the font files already
  exist in the project.
- **This scaffold uses Tailwind v4** (`@tailwindcss/postcss` plugin) —
  not v3. Don't add a `tailwind.config.ts` / `tailwind.config.js`; v4 is
  CSS-first. Theme tokens, custom utilities, and content paths all live
  in `styles/tailwind.css` via `@theme { ... }` and `@source`. Adding a
  v3-style JS config silently does nothing under v4 and is a known
  failure mode for AI builds porting from v3 muscle memory.
- **Do NOT collapse the layout into root-level `index.html` + `style.css`
  + `script.js`.** Next.js does NOT use a root `index.html` — the App
  Router entry is `app/layout.tsx` (root shell) + `app/page.tsx` (home).
  A root `index.html` is ignored entirely; root `style.css` / `script.js`
  are never bundled unless imported from a route file (and you should
  not — use `styles/tailwind.css` for global styles and component-level
  styles or Tailwind classes for the rest).
- Do not delete the scaffold-invariant files listed above.
