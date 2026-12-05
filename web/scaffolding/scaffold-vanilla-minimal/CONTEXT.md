# Context

This is the **minimal vanilla scaffold**. The contract:

- One `index.html`. Inline `<style>` and `<script>` are the default home for
  CSS and JS.
- No bundler. No transpile. No `npm install`. The browser runs the files
  directly.
- No framework. No router. No state library. The only design system is the
  small `:root` token block in `index.html` (`--bg`, `--fg`, `--muted`,
  `--accent`, with a `prefers-color-scheme: dark` override) and a centered
  `<main>` with system-font typography — starting points, not constraints.

When the user asks for a single-page anything (landing page, calculator,
clock, snake game, embed widget), this is the fast path: write the markup,
style, and script directly into `index.html` and ship.

If the build clearly needs more than one page, dependencies, or a build
step, the wrong scaffold was picked — say so and stop, rather than
reinventing those things from scratch here.
