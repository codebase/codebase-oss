# Project Context

> The agent reads this file on every build turn. Fill it in — terser and
> clearer beats longer and vague. Every sentence becomes context tokens,
> so keep it tight.

## What we're building
The project owner's request (above, when present) defines the product. Start
from a polished product shell for a software surface, dashboard, or workflow
app rather than a generic template landing page.

## Tech decisions already made
- Framework: Next.js 15.5 (App Router)
- Language: TypeScript 5.9 (strict mode)
- Styling: **Tailwind v4** (CSS-first config — no JS config file; tokens via
  `@theme` in `styles/tailwind.css`)

## Design: one file to retheme
`styles/tailwind.css` defines the palette as CSS variables for light and
(OS-driven) dark — `--background`, `--foreground`, `--surface`, `--muted`,
`--muted-foreground`, `--border`, `--primary`, `--success`, `--warning`,
`--danger` with their `-foreground` pairs — and exposes them through
`@theme inline` as `bg-primary`, `text-muted-foreground`, `bg-surface`,
`border-border`, `rounded-sm/md/lg` (4/8/12px), `font-sans`, `font-mono`.
Change the look there — never hardcode hex in components. Every
text/background pair passes 4.5:1 in both themes; the same palette ships in
the vanilla and React scaffolds. Focus rings and `prefers-reduced-motion`
are handled in the base layer.

## What Ships Ready (use, don't re-implement)

| Capability | Where | Use |
|------------|-------|-----|
| Routing | `app/` directory (App Router) | `app/<segment>/page.tsx` |
| Root shell | `app/layout.tsx` | `<header>` with `APP_NAME` + primary nav, `metadata` title template, styles import; pages render `<main>` |
| Error boundary | `app/error.tsx` | edit it; don't recreate |
| Not-found page | `app/not-found.tsx` | edit it; don't recreate |
| Favicon | `app/icon.svg` | replace the file |
| Tailwind | **Tailwind v4** (`@tailwindcss/postcss`; CSS-first — no `tailwind.config.ts`) | utility classes; tokens in `styles/tailwind.css` |
| Components | `components/Button/` (link when given `href`, else `<button>`; `intent`: primary, secondary, danger; `size`: sm, lg), `components/Tooltip/` (Radix) | follow their pattern; there is no shadcn-style `components/ui/` |
| Example feature | `components/Checklist/` | `"use client"` list + form + stat tiles on the tokens; replace it with the product's first screen |
| Radix primitives | installed: accordion, checkbox, dialog, dropdown-menu, form, label, popover, radio-group, scroll-area, select, slider, switch, tabs, toggle-group, tooltip | `import * as Dialog from "@radix-ui/react-dialog"` |
| Validation | `zod` (installed) | parse form data in Server Actions or route handlers; add `react-hook-form` to `package.json` only if client-side form state gets complex |
| Motion | `framer-motion` (installed) | keep it subtle and respect `prefers-reduced-motion` |
| Icons | `lucide-react` (installed) | tree-shaken icon set |
| Tests | Vitest + Testing Library (jsdom) | `npm test` (`components/Button/Button.test.tsx` shows the pattern) |
| Fonts | system stack or existing `next/font/local` files | sandbox-safe; no runtime font fetch |
| Images | plain `<img>` with `width` + `height` | `next/image` only for static files under `public/` |
| Lint | ESLint (Next config) + Prettier | `npm run lint` / `npm run prettier:fix` |
| Type check | `tsc --noEmit` (runs inside `next build`) | strict mode |

**Adding a route:** `app/<route>/page.tsx`. Optional `loading.tsx`,
`error.tsx`, `layout.tsx` colocated. Server Component by default.

**Adding a Server Action:** create `app/<feature>/actions.ts` with
`"use server"` at the top. Import server-action functions into a
client form.

**Adding an API route:** `app/api/<resource>/route.ts` exporting `GET` /
`POST` / etc. Use `Response.json(...)` or `NextResponse.json(...)`.

## Starter content (replace, don't keep)
`APP_NAME` ("Starter"), the `Overview` page copy and the `Checklist` are
placeholders that show the primitives working. The build replaces them with
the requested product; an untouched `app/page.tsx` fails the build gate.

## Decisions already locked
These are load-bearing — do NOT re-litigate on later turns unless the user
explicitly asks.
- Stack: Next.js App Router + Tailwind + TypeScript. No Pages Router, no
  alternate styling system, no JS migration.
- Data layer: none wired by default. Do not add Prisma / Drizzle / Convex
  / Supabase / auth libraries unless the prompt requires them.
- Rendering posture: server-first. Client components only for interactivity.

## Architecture defaults
- Keep server/client boundaries intentional
- Keep presentation, API calls, and persistence concerns separated
- Validate request and form input at the boundary where it enters the system
- Prefer additive changes to the app shell over parallel architectures

## Quality bar
- Each change should be release-candidate quality
- New important logic should be testable and usually tested
- Mobile usability and accessibility are required, not deferred

## Audience
Default audience: users who value speed, clarity, trustworthy UI, and
predictable flows over flashy presentation.

## Non-goals
- Do not add auth, billing, databases, queues, or background jobs unless the
  prompt explicitly needs them
- Do not convert a product request into a marketing microsite by default
- Do not replace App Router or Tailwind just because another stack is familiar
