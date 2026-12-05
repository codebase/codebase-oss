# React scaffold

React 19 + Vite 7 + strict TypeScript + Tailwind CSS v4, with a tokenised theme,
a system-following light/dark provider and two shadcn-style components. It
exists so a build starts from a stable, production-shaped baseline instead of
regenerating boilerplate.

## What is already wired

- Vite with `base: './'` so the built `dist/` works under any preview prefix
- Tailwind v4 with `@theme` tokens in `src/index.css` (one file to retheme; the
  same palette ships in the vanilla and Next scaffolds)
- `ThemeProvider` + `ThemeToggle` (light / dark / system, persisted, no flash)
- `Button` and `DropdownMenu` (Radix + class-variance-authority)
- Vitest 3 + React Testing Library on happy-dom (`npm test`), ESLint 9 flat
  config + Prettier (`npm run lint`)

## Quick start

```bash
npm install
npm run dev
```

## Layout

```
index.html                 title, favicon, pre-paint theme script
src/main.tsx               mounts <App />
src/App.tsx                app shell: header + main
src/components/            checklist.tsx (example feature), theme-provider.tsx, theme-toggle.tsx
src/components/ui/         button.tsx, dropdown-menu.tsx
src/index.css              Tailwind import + design tokens (@theme)
eslint.config.js           ESLint 9 flat config
public/                    favicon.svg
```

## Working in it

- Replace `src/App.tsx` and the example `Checklist` with the product; keep the
  header + `<main>` shape and the `ThemeProvider` wrapper.
- Set the tab title in `index.html` and the header name in `src/App.tsx`.
- Retheme in `src/index.css`; add components under `src/components/`.
- `RULES.md` lists the files the validator expects to exist; `CONTEXT.md`
  carries the product context the build reads every turn.

## Branding

Starter copy is neutral on purpose. A generated app is never branded with the
platform's name; the build gives it the user's brand or a short, fitting
product name of its own.
