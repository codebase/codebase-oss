# Conventions — scaffold-next

<!-- How to write code in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Coding Standards
- Keep the App Router structure coherent; prefer route groups and local
  components over ad hoc top-level sprawl.
- Use TypeScript strictly and type server/client boundaries intentionally.
- Retheme in `styles/tailwind.css` (the `@theme` tokens) and reuse the
  utilities they produce (`bg-primary`, `text-muted-foreground`, `bg-surface`,
  `rounded-lg`…) before adding new colors, radii, or spacing values.
- Validate external input with explicit schemas when the feature accepts it.
- Keep new business logic testable; add tests when the change is non-trivial.
- Preserve clean boundaries between UI, route handlers, and data logic.
- Keep accessibility basics intact: semantic HTML, visible focus states, labels
  for icon-only actions, and sufficient contrast in both themes.

## Verification

- For meaningful behavior changes, run `npm run test`.
- For linting, run `npm run lint`.
- For changes that affect runtime or bundling, run `npm run build`.
- If you skip verification, state why in the final response.

## Things to Avoid
- Do not leave third-party starter branding, logos, or marketing copy in the app.
- Do not add a second styling system on top of Tailwind without a clear reason.
- Do not turn every component into a client component by default.
- Do not hardcode secrets, analytics, or tracking.
- Do not use banned patterns like `eval`, `Function`, or casual `any`.
- Do not add auth, payments, persistence, or job infrastructure unless the
  prompt clearly requires them.
- Do not add heavy utility libraries or extra frameworks for simple features.
- Codebase hosting publishes `next build` as a static export (`out/`). Route
  handlers, server actions, middleware, `next/headers` and `force-dynamic`
  pages keep the app from publishing there; add them only when the user
  needs a server, and say so.

## Patterns to Follow
- Default to server components; add `"use client"` only when interactivity needs it.
- Put route-specific UI next to the route that owns it.
- Model loading, empty, and error states explicitly for data-backed screens.
- Keep metadata, page titles, and placeholder product copy aligned to the
  current brand choice.
- Design for 375px first, then scale up to tablet and desktop.
