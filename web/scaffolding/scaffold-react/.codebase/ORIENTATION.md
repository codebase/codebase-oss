## This project
- Scaffold: **scaffold-react** — Vite 7 + React 19 + TypeScript + Tailwind v4. Declared deps: react, react-dom, two Radix primitives (dropdown-menu, slot), lucide-react, class-variance-authority, clsx, tailwind-merge; dev: tailwindcss v4, vitest 3 + @testing-library/react. **No router is installed.** Most apps are one screen with local state; if the request genuinely needs routes, add `react-router-dom` to `package.json` and use `HashRouter`.
- Preview routing: builds are served below `/preview/<projectId>/`, not always at the origin root. Prefer hash routing for a static Vite SPA. If you add React Router, use `HashRouter`, not an unconfigured `BrowserRouter`; otherwise the preview prefix can render a blank route.
- The preview sandbox has no outbound font network. Do not add Google Fonts imports, font download scripts, or `@font-face` URLs unless the referenced font files already exist in the project; use a polished system stack instead.
- Entry: `src/main.tsx` → `src/App.tsx` (header + `<main>`, wrapped in `ThemeProvider`). Components go in `src/components/`; `src/components/checklist.tsx` is the example feature to replace. Styles via Tailwind utility classes; the design tokens (one file to retheme) live in `src/index.css` and the `@theme` block there maps them to utilities — there is no `tailwind.config.js`.
- Tab title and favicon live in `index.html` and `public/favicon.svg`; the header name is `APP_NAME` in `src/App.tsx`. Set all three to the product — they are editable.
- Dependencies are installed by the platform before the build; do not run `npm install` yourself. To add a package, declare it in `package.json`. The platform runs the Vite build (it emits to `dist/`) after you finish.
- Vite rule: `index.html` at the project root references **source** files (`/src/main.tsx`). Vite transforms these into hashed `dist/` references on build. Do not rewrite `index.html` to point at `dist/` — fix source code instead if the preview looks off.
- Editing `src/App.tsx` to make the page what the user asked for is exactly the job — the file is listed in RULES.md only so you don't delete it.
- At {{MOBILE_VIEWPORT_WIDTH}}px mobile width, header navigation, CTA groups, filter tabs, and other action rows must collapse into a menu, wrap, or stack without clipping. Every primary link and action must remain visibly reachable; if navigation collapses, render an obvious accessible menu control. Put responsive overrides after the base rules they override, or otherwise ensure the responsive declarations win the cascade. A closed off-canvas drawer must be unmounted/`display: none` while closed or contained in a fixed viewport layer so its transform never increases document scroll width.
- Architecture (file → file imports):
```
index.html              (Vite entry; references /src/main.tsx — DO NOT rewrite to /dist/*)
  └── src/main.tsx       (ReactDOM.createRoot().render(<App />))
       └── src/App.tsx                                (header + <main>, ThemeProvider)
            ├── src/components/checklist.tsx           (example feature — replace)
            ├── src/components/theme-provider.tsx, theme-toggle.tsx
            ├── src/components/ui/button.tsx, dropdown-menu.tsx
            └── src/index.css                         (Tailwind import + @theme design tokens)
vite.config.ts, tsconfig*.json   (build glue — touch only when adding plugins)
```
- **Forbidden flat layout:** root-level `script.js` / `style.css` are orphan files Vite never bundles — the preview will keep loading the original scaffold. Edit `src/App.tsx` and add components under `src/components/`.
{{IMAGES_LINE}}
- First move: `list_files src/` or `read_file src/App.tsx`, then go. Don't narrate — act.
