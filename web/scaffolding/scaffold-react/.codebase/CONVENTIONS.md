# Conventions — scaffold-react

<!-- How to write code in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Coding Standards
- Keep React components small and composable; extract repeated UI instead of
  growing `src/App.tsx` into a monolith.
- Use TypeScript strictly. Prefer explicit prop types over `any`. `any` and
  `as any` are flagged by the default ESLint config; type properly or use
  `unknown` + narrow.
- Retheme in `src/index.css` (the `@theme` tokens) and reuse the utilities
  they produce (`bg-primary`, `text-muted-foreground`, `bg-surface`,
  `rounded-lg`…) before inventing new colors, radii, or spacing values.
- Validate external input at the boundary of the feature that receives it.
- Prefer async APIs and non-blocking flows; do not introduce synchronous
  hot-path work without a strong reason.
- New non-trivial logic should come with tests or an explicit reason it does not.
- Keep accessibility basics intact: semantic HTML, visible focus states, labels
  for icon-only actions, and sufficient contrast in both themes.
- For dense dashboards and developer-tool panels, avoid low-contrast small text
  like `text-gray-400`, `text-slate-400`, `text-zinc-400`, or `text-[10px]`
  on dark/surface backgrounds. Prefer tokenized foreground colors or pairs such
  as `text-slate-700 dark:text-slate-200`, `text-gray-800 dark:text-gray-100`,
  and `text-muted-foreground` only when the token passes on the actual panel.

## Verification

- For meaningful UI or logic changes, run `npm run test`.
- For code quality checks, run `npm run lint`.
- If you add or change build behavior, run `npm run build`.
- If you skip verification, state why in the final response.

## Things to Avoid
- Do not introduce a second styling system on top of Tailwind unless required.
- Do not add heavyweight state libraries for local UI state.
- Do not hardcode secrets, analytics, or tracking behavior.
- Do not use banned patterns like `eval`, `Function`, or casual `any`.
- Do not add auth, payments, persistence, or background jobs unless the prompt
  clearly requires those capabilities.
- Do not introduce large utility libraries or new frameworks to solve small problems.

## Patterns to Follow
- Create feature folders or co-locate components when a screen becomes nontrivial.
- Prefer semantic HTML wrapped with Tailwind utility classes.
- For forms, add `react-hook-form` + `zod` when validation matters.
- For async states, show explicit loading, empty, and error states.
- Design mobile-first, then scale up; keep tap targets comfortable.
