# Next.js scaffold

Next.js 15 (App Router) + React 19 + strict TypeScript + Tailwind CSS v4, with
a tokenised theme, a shared header in the root layout, error and not-found
boundaries and two components. It exists so a build starts from a stable,
production-shaped baseline instead of regenerating framework setup.

## What is already wired

- App Router with `app/layout.tsx` (header, metadata),
  `app/page.tsx`, `app/error.tsx`, `app/not-found.tsx`, `app/icon.svg`
- Tailwind v4 with `@theme` tokens in `styles/tailwind.css` (one file to
  retheme; the same palette ships in the vanilla and React scaffolds); dark
  mode follows the OS
- `Button` (link or native button, token colors) and `Tooltip` (Radix)
- Vitest + Testing Library (`npm test`), ESLint + Prettier (`npm run lint`)
- `basePath` from `CODEBASE_PREVIEW_BASE_PATH` so previews work under a prefix

## Quick start

```bash
npm install
npm run dev
```

Open <http://localhost:3000>.

## Layout

```
app/layout.tsx             root shell: <header>, metadata, styles import
app/page.tsx               home — server component, renders <main>
app/error.tsx              error boundary ("use client")
app/not-found.tsx          404 page
app/icon.svg               favicon
components/Button/         Button.tsx + test
components/Checklist/      example client feature — replace it
components/Tooltip/        Radix tooltip
styles/tailwind.css        tokens (@theme) + base styles
```

## Working in it

- Replace the `Checklist` and the copy in `app/page.tsx` with the product;
  keep `<header>` in the layout and `<main>` in each page.
- Set the app name in `app/layout.tsx` (`APP_NAME`) and page titles through
  each page's `metadata`.
- Retheme in `styles/tailwind.css`; add routes as `app/<segment>/page.tsx`.
- `RULES.md` lists the files the validator expects to exist; `CONTEXT.md`
  carries the product context the build reads every turn.

## Branding

Starter copy is neutral on purpose. A generated app is never branded with the
platform's name; the build gives it the user's brand or a short, fitting
product name of its own.
