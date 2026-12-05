# Project Context

> The agent reads this file on every build turn. Keep it short, concrete,
> and current. Every sentence becomes prompt context.

## What we're building
The project owner's request (above, when present) defines the product. Start
with a polished product surface for a developer tool, internal dashboard, or
workflow UI rather than a generic landing page.

## Tech decisions already made
- Framework: React 19 + Vite 7
- Language: TypeScript (strict mode)
- Styling: Tailwind CSS v4; tokens live in `src/index.css` (`@theme`)
- Routing: none installed; keep to one screen unless the feature set truly
  needs routes (then `react-router-dom` with `HashRouter`)

## Design: one file to retheme
`src/index.css` holds the tokens as hex (`--background`, `--foreground`,
`--surface`, `--muted`, `--muted-foreground`, `--border`, `--primary`,
`--primary-foreground`, `--success`, `--warning`, `--danger`) for `:root` and
`.dark`; the `@theme inline` block below them maps them to `bg-primary`,
`text-muted-foreground`, `bg-surface`, `border-border`, `rounded-lg` (12px) /
`-md` (8px) / `-sm` (4px) and so on, with the shadcn names (`card`, `popover`,
`secondary`, `accent`, `destructive`, `input`, `ring`) as aliases. There is no
`tailwind.config.js` — v4 is CSS-first. Change the look there — never hardcode
hex in components. Every text/background pair passes 4.5:1 in both themes; the same
palette ships in the vanilla and Next scaffolds. `prefers-reduced-motion` is
honoured globally.

## What Ships Ready (use, don't re-implement)

| Capability | Where | How to use |
|------------|-------|-----------|
| App shell | `src/App.tsx` | `<header>` with `APP_NAME` + `<main>`, wrapped in `ThemeProvider`; tab title and favicon in `index.html` / `public/favicon.svg` |
| Theme | `src/components/theme-provider.tsx`, `theme-toggle.tsx` | `useTheme()` → `{ theme, setTheme }`; light / dark / system, persisted under `theme`, applied before first paint by the `index.html` script |
| UI components | `src/components/ui/button.tsx` (`variant`: default, outline, ghost, secondary, destructive, link; `size`: sm, default, lg, icon; `asChild`), `src/components/ui/dropdown-menu.tsx` | shadcn-style; follow their pattern for new ones (`cn()` from `src/lib/utils.ts`) |
| Example feature | `src/components/checklist.tsx` | list + form + stat tiles on the tokens; replace it with the product's first screen |
| Icons | `lucide-react` (installed) | `import { Plus } from "lucide-react"` |
| Radix primitives | `@radix-ui/react-dropdown-menu`, `react-slot` installed | add other `@radix-ui/react-*` packages to `package.json` when needed |
| Forms + validation | not pre-wired | add `react-hook-form` + `zod` to `package.json` when validation matters |
| Tests | Vitest 3 + Testing Library, happy-dom | `npm test` (`src/App.test.tsx` shows the pattern) |
| Lint / types | ESLint 9 (`eslint.config.js`) + Prettier (`npm run lint`), `npx tsc --noEmit` | strict mode; both run clean on the pristine scaffold |

**Adding a feature:** create files under `src/features/<feature>/` (or
`src/components/<Component>.tsx` for shared UI). Co-locate component +
test when possible.

## Starter content (replace, don't keep)
`APP_NAME` ("Starter"), the `Overview` heading and the `Checklist` are
placeholders that show the primitives working. The build replaces them with
the requested product; an untouched `src/App.tsx` fails the build gate.

## Decisions already locked
Load-bearing choices — do NOT revisit on later turns unless the user
explicitly asks.
- Stack: React + Vite + TypeScript + Tailwind. No framework swap, no
  parallel styling system, no JS-only migration.
- State: component-local first; reach for a store only when shared state
  is real. No Redux / MobX / Jotai by default.
- Data layer: none wired. Do not add auth, DB, or server libraries unless
  the prompt requires them.

## Architecture defaults
- Keep presentation, state, API access, and persistence concerns separated
- Validate external input at boundaries, not ad hoc deep in components
- Prefer async flows with explicit loading, empty, and error states
- Avoid introducing heavyweight abstractions until the product actually needs them

## Quality bar
- Treat each commit like a release candidate
- New business logic should be testable and usually tested
- Mobile usability at 375px is required, not optional retrofit work

## Audience
Default audience: builders, operators, or internal teams who care about
clarity, speed, and reliable task completion more than novelty.

## Non-goals
- Do not add authentication, billing, databases, or backend APIs unless the
  prompt actually requires them
- Do not turn the app into a marketing site if the request is product-focused
- Do not replace the scaffold stack just to match personal preference
