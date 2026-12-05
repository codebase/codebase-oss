# scaffold-vanilla-minimal

The smallest possible starting point — one `index.html` with inline `<style>` and
`<script>`. No bundler, no framework, no design system, no routing layer.

## Use this when

- The build is a single page (landing page, calculator, demo, game, embed).
- You want the fewest moving parts to teach the agent about.
- You're prototyping a static idea and don't yet know what shape it'll take.

## Don't use this when

- You need multiple routes — use [scaffold-vanilla](../scaffold-vanilla) (hash
  router, page system, design tokens) or `scaffold-react` instead.
- You need a build step, TypeScript source, or npm dependencies.

## Layout

```
index.html              ← everything starts here (inline <style> + <script>)
assets/                 ← static images, fonts
package.json            ← codebase:check script only — no deps
tsconfig.json           ← enables @ts-check on .js files via JSDoc
.codebase/              ← scaffold manifest + check
```

## Adding code

- **Small JS:** put it in the `<script>` tag at the bottom of `index.html`.
- **Module JS:** change `<script>` to `<script type="module" src="app.js">` and
  add `app.js`. Import other files with relative paths (`./helpers.js`) or full
  ESM CDN URLs (`https://esm.sh/htm`).
- **Styles:** put them in the `<style>` tag in `<head>`, or move to `styles.css`
  and `<link rel="stylesheet" href="styles.css">`.
- **Types:** add `// @ts-check` at the top of any `.js` file you add and use
  JSDoc to annotate. Run `npm run codebase:check` to verify the scaffold.

No `npm install`, no `npm run build`. The browser runs your files directly.
