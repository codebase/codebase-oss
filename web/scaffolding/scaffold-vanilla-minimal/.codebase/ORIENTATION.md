## This project
- Scaffold: **scaffold-vanilla-minimal** — the smallest possible starting point. One `index.html`, **no build step, no framework, no npm dependencies, no routing layer**. Browser runs the files directly.
- Entry: `index.html` at project root. Inline `<style>` and `<script>` blocks are the default home for CSS and JS — don't reach for separate files until the inline content is genuinely too large to read.
- Type-safety: any `.js` you add starts `// @ts-check` + JSDoc types. `npm run codebase:check` is the scaffold's dependency-free verification command; **do not** run `npx tsc`, add `.ts`/`.tsx` files, dependencies, or build scripts.
- **No bare imports** — `import x from "lodash"` won't resolve. Use full ESM CDN URLs (`https://esm.sh/lodash`) or relative paths (`./helpers.js`) inside `<script type="module">`.
- **No router, no store, no DOM helpers.** This scaffold deliberately omits the conventions in `scaffold-vanilla`. Write `document.querySelector`, use plain `let`/event listeners, navigate with anchors — that's the point.
- Architecture (everything starts at one file):
```
index.html              (the whole app — inline <style> + <script> are normal)
  └── assets/           (favicon, images)
package.json            (codebase:check only — never add deps)
tsconfig.json           (enables @ts-check on any .js you add)
```
- **If the user asks for multiple routes, a design system, or a framework — stop.** The wrong scaffold was picked. Say so and recommend `scaffold-vanilla` (small SPA with primitives) or `scaffold-react` (component framework).
{{IMAGES_LINE}}
- First move: `read_file index.html` (it's already inlined for you below), then edit it. Don't narrate — act.
