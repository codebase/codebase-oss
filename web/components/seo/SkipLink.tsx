// WCAG 2.4.1 Bypass Blocks — keyboard affordance that jumps focus to the
// main landmark. Visually hidden until focused. Rendered at the top of
// <body>, above any provider, so it works on pages where Mantine (or any
// other context) has not hydrated yet. CSS-only: no hooks, no context,
// no client boundary — safe to render during SSR.

export function SkipLink(): React.ReactElement {
  return (
    <a className="codebase-skip-link" href="#main">
      Skip to main content
    </a>
  );
}
