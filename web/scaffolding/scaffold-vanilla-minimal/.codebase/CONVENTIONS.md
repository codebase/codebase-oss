# Conventions — scaffold-vanilla-minimal

<!-- How to write code in this scaffold. RULES.md holds the invariants every
     model gets; this file is injected for the in-house model tier. -->

## Layout

- `index.html` is the entry. Inline `<style>` and `<script>` are the
  default. Split into `.css` / `.js` files at the project root only when
  the inline content is large enough to be hard to read.
- `assets/` for static files (images, fonts, audio).
- If you need helper modules, use `<script type="module">` and relative
  imports (`./helpers.js`).
- Keep the page readable at 375px: one column, no fixed widths wider than
  the viewport, visible focus on anything clickable.
