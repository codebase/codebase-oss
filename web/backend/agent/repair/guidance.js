/**
 * Repair guidance: the evidence-specific advice, scaffold reminders and
 * prompt text fed to the model for a repair turn.
 */
import { WORKSPACE_MOBILE_VIEWPORT } from '../qualityViewports.js';
import { effectiveProjectType } from './checks.js';

export function buildRepairEvidenceGuidance(warnings = []) {
  const joined = warnings.map((warning) => String(warning || '')).join('\n');
  const guidance = [];
  const untouchedRoot = defaultStarterRootTarget(warnings);
  if (untouchedRoot) {
    guidance.push(
      `Untouched scaffold root: replace \`${untouchedRoot}\` as the first source edit in this repair. Do not create or edit supporting files until the root no longer contains the starter UI; import components that already exist, then fill any genuinely missing dependencies afterward.`,
    );
  }
  if (/missing-local-import|Local import ["'][^"']+["'] does not resolve|Could not load [^\n]+\(imported by/i.test(joined)) {
    guidance.push(
      'Missing local modules: the scaffold check reports all unresolved local imports in one pass. Treat that complete list as one repair unit. In your first source-write turn, create every genuinely required module with the exported symbol its importer expects, preferably with one multi_edit or parallel write_file batch; remove only imports and routes that are outside the user request. Do not plan, create tasks, or stop after the first module. Make every listed local import resolve before stopping; the platform will rerun validation after the source writes.',
    );
  }
  if (/missing-next-redirect-target|Literal redirect target ["'][^"']+["'] does not resolve to an App Router page/i.test(joined)) {
    guidance.push(
      'Missing Next redirect destination: make every literal redirect target named by the scaffold check resolve in the first source-write turn. Create the destination `app/.../page.tsx` files (route groups do not alter URLs), or change the redirect only when an existing route already fulfills the requested flow. Do not plan, create tasks, or spend the repair turn on shared polish before the redirected page renders.',
    );
  }
  if (/ReferenceError:\s*location is not defined/i.test(joined)) {
    guidance.push(
      'Next server rendering: `location`, `window`, and `document` do not exist while Next renders on the server. Do not read them during module initialization or render. Prefer Next navigation hooks inside a `"use client"` component, or move the browser-global read into `useEffect`/an event handler guarded by `typeof window !== "undefined"`.',
    );
  }
  if (/useSearchParams\(\) should be wrapped in a suspense boundary/i.test(joined)) {
    guidance.push(
      'Next App Router: move the component that calls `useSearchParams()` behind a `<Suspense fallback={...}>` boundary exported by the page, or receive `searchParams` in the server page and pass plain values into the client component. Adding `force-dynamic` does not satisfy this build requirement.',
    );
  }
  if (/\bbrowser-route-error\b[\s\S]*\b404 document\b/i.test(joined)) {
    guidance.push(
      'Missing preview routes: create source route files for every distinct 404 document URL before adding shared components, polish, or optional flows. Start with the first listed route and make all listed routes exist in this repair by reusing the components and demo data already present. For Next App Router, map literal URLs to `app/<route>/page.tsx` and dynamic resource URLs to one `app/<route>/[id]/page.tsx`; keep each page minimal but complete.',
    );
  }
  if (/\bbrowser-runtime-error\b[\s\S]*(?:hydration failed|hydrated but some attributes)/i.test(joined)) {
    guidance.push(
      'Next preview hydration: inspect the component and attribute shown in the React diff, then search every source file and fix all hydration hazards in one pass because React may reveal only one mismatch per check. A `"use client"` component is still server-rendered for its first frame, so rendered values must match on the server and the browser. Remove render-time `Math.random()`, `Date.now()`, `new Date()`, locale-dependent date formatting, and `typeof window` branches; use deterministic seeded demo values, add an explicit time zone to date formatting, or initialize stable state identically and update it in `useEffect` after mount. For a mismatched date, trace the value through both its parser and formatter: parse a date-only string as UTC with `new Date(`${iso}T00:00:00Z`)` or format its parts directly. A formatter option such as `timeZone: "UTC"` does not make `new Date(`${iso}T00:00:00`)` deterministic because that input is local midnight. The browser URL is also namespaced as `/preview/<projectId>/...`: normalize every `usePathname()` value used for rendered text, classes, or attributes such as `aria-current` with `const pathname = (usePathname().replace(/^\\/preview\\/[^/]+/, "") || "/")`. Do not hide this with `suppressHydrationWarning`; make the first server and client render identical.',
    );
  }
  if (/\bbrowser-content-error\b[\s\S]*blank or nearly empty route/i.test(joined)) {
    guidance.push(
      'Prefixed SPA routing: Codebase previews run below `/preview/<projectId>/`. If this Vite app uses React Router `BrowserRouter`, replace it with `HashRouter` (including the import) for a portable static preview, or configure and test an explicit dynamic basename. If it uses TanStack code-based routing, `path: "/"` is an index route and cannot own child pages: make the persistent `<Outlet />` shell a pathless route with an `id`, keep child routes under it, and reserve `path: "/"` for actual root content or a redirect. Make the router source your first edit; do not add a test or inspect package internals before fixing the named blank routes. Do not patch `dist/`.',
    );
  }
  if (/\bbrowser-content-error\b[\s\S]*stub content/i.test(joined)) {
    guidance.push(
      'Placeholder content: browser QA found visible stub routes or sections. Search the source router and components for every quoted placeholder such as "Coming soon", "TODO", or "Under construction" and replace all of them with complete, user-facing content and interactions. Fix every URL named in the evidence, not only the first route, and do not hide or rename the placeholder text.',
    );
  }
  if (/\bbrowser-content-error\b[\s\S]*missing data rendered to users/i.test(joined)) {
    guidance.push(
      'Visible missing-data sentinel: inspect the rendering call that owns the exact route and surrounding collection before changing record fields. In a vanilla DOM app, native `replaceChildren()` and `append()` stringify direct `null`/`undefined` arguments. Do not pass a conditional `condition ? node : null` directly to those APIs; build an array of actual Nodes, filter absent values, and spread it with `replaceChildren(...nodes)` or `append(...nodes)`. Preserve legitimate nullable data in the store and remove the rendering leak at its DOM boundary; browser QA will revisit every named route.',
    );
  }
  if (/(?:mobile|tablet) (?:horizontal overflow|clipped content|clipped control)\b/i.test(joined)) {
    guidance.push(
      `Responsive viewport overflow: make the source element named by the browser selector your first edit. Use at most one focused search/read to locate its distinctive classes; if the evidence names only document width, inspect the widest visible element and every larger rendered off-screen element in its parent chain; do not start with \`codebase:check\` or inspect unrelated navigation/layout files. Make the element fit at the reported ${WORKSPACE_MOBILE_VIEWPORT.width}px mobile or 768px tablet width with responsive stacking or wrapping, \`min-width: 0\`, \`width: 100%\`, \`max-width: 100%\`, and smaller responsive gaps/padding. Check fixed-width charts, tables, toolbars, long labels, navigation action groups, tabs, and translated sidebars. If a closed drawer is named because its off-canvas transform expands document width, unmount it or use \`display: none\` while closed, then render it in a fixed viewport-contained layer when open. Preserve the control and its full label; do not conceal the failure or ordinary content overflow with page-level \`overflow: hidden\`, clipping, ellipsis, transforms, or off-screen positioning. Preserve every primary route and action as a visibly reachable action; if navigation collapses, add an obvious accessible menu control instead of hiding links. Put responsive overrides after the base rules they override, or otherwise ensure the responsive declarations win the cascade. The platform will rebuild and rerun the browser check after your source edit.`,
    );
  }
  if (/\bbrowser-runtime-error\b[\s\S]*Cannot read propert(?:y|ies) of (?:null|undefined)/i.test(joined)) {
    guidance.push(
      'Runtime state invariant: inspect the complete member chain and the state loader/defaults named by the stack. If a parent object or collection can be missing after persistence, migration, or a context projection, restore/merge its complete default shape and fix every sibling access by exposing every collection consumed by the same screen in one edit. Check sibling `.filter()`, `.map()`, and `.some()` consumers before stopping. Do not merely optional-chain the one property currently named by the browser; that can hide required state and only expose the next property crash.',
    );
  }
  if (/Maximum call stack size exceeded[\s\S]*(?:subscriber|subscribe|store|recompute)/i.test(joined)) {
    guidance.push(
      'Reactive store feedback loop: a store subscriber is synchronously writing to the same store, recursively notifying itself. Remove the write from that subscription, compute the derived value without storing it, or guard the update with a real equality/reentrancy check so unchanged derived state does not call `set()` again. Fix the first application frame; do not catch or suppress the RangeError.',
    );
  }
  if (/k\.rgba is not a function/i.test(joined)) {
    guidance.push(
      'KAPLAY does not expose `k.rgba()`. In draw option objects, replace `color: k.rgba(r, g, b, a)` with `color: k.rgb(r, g, b), opacity: a`. Replace every occurrence in source, including conditional expressions, and do not edit the vendored KAPLAY runtime.',
    );
  }
  if (/Duplicate component property:\s*["']radius["']/i.test(joined)) {
    guidance.push(
      'KAPLAY component ownership: `k.circle(...)` and `k.rect(..., { radius })` already install the object `radius` property. In that same `k.add([...])` array, remove only a duplicate `radius` key from a plain custom component object and preserve unrelated custom keys such as `outline`, `draw`, or update handlers.',
    );
  }
  if (/kaplay-grid-index-out-of-bounds|Cannot set properties of undefined \(setting ['"]\d+['"]\)/i.test(joined)) {
    guidance.push(
      'KAPLAY grid bounds: `empty(rows, cols)` creates a row-major array addressed as `grid[row][col]`. Fix the exact literal write named by the checker/runtime evidence, then inspect every write in that same level initializer for swapped row/column indices or dimensions. Preserve the intended level layout; do not hide the crash with optional chaining or silently skip the write.',
    );
  }
  if (/kaplay-scale-without-component|Bad value for lerp\(\): undefined,\s*1/i.test(joined)) {
    guidance.push(
      'KAPLAY scale ownership: an object only has a vector `.scale` property when its `k.add([...])` array includes `k.scale(...)`. Add `k.scale(1)` to the exact object whose `.scale.x`/`.scale.y`/`scaleTo()` is read or animated; do not guard an undefined scale or edit the vendored engine.',
    );
  }
  if (/invalid-kaplay-scalar-scale-assignment|The scale property on scale is a vector/i.test(joined)) {
    guidance.push(
      'KAPLAY scalar scaling: an object `.scale` property is a vector. Replace numeric assignments such as `object.scale = 1.08` with `object.scaleTo(1.08)` or `object.scaleBy(...)`, and inspect the same file for every numeric `.scale` assignment.',
    );
  }
  if (/invalid-kaplay-scalar-lerp|\.pos\.(?:x|y)\.lerp is not a function/i.test(joined)) {
    guidance.push(
      'KAPLAY scalar interpolation: `object.pos.x` and `.y` are numbers, not Vec2 objects with instance methods. Replace `object.pos.x.lerp(target, t)` with `k.lerp(object.pos.x, target, t)` and inspect the same movement block for the y-coordinate form.',
    );
  }
  if (/kaplay-angle-without-component|Bad value for lerp\(\): undefined,\s*0/i.test(joined)) {
    guidance.push(
      'KAPLAY rotation ownership: an object only has a numeric `.angle` when its `k.add([...])` array includes `k.rotate(...)`. Add `k.rotate(0)` to the exact object whose angle is read or animated; do not initialize an unrelated variable or edit the vendored engine.',
    );
  }
  if (/invalid-kaplay-visible-property/i.test(joined)) {
    guidance.push(
      'KAPLAY visibility: game objects use `object.hidden = true` to hide and `object.hidden = false` to show. Replace every `object.visible = ...` assignment in the affected UI state because that unsupported property silently leaves the object rendered.',
    );
  }
  if (/invalid-kaplay-hidden-component-assignment|only pass a component or a string to \.use\(\), you passed a ["']boolean["']/i.test(joined)) {
    guidance.push(
      'KAPLAY hidden state: remove `k.hidden = true` from every `k.add([...])` component array because the assignment evaluates to a boolean. After each object is created, set `object.hidden = true`; keep later `object.hidden = false/true` show-hide updates intact.',
    );
  }
  if (/invalid-kaplay-config-scale/i.test(joined)) {
    guidance.push(
      'KAPLAY canvas sizing: the top-level `window.kaplay({...})` option `scale` must be numeric. Replace `scale: "fit"` with `letterbox: true` when fixed `width` and `height` are present, or remove the fixed dimensions and scale together. Do not edit the vendored engine.',
    );
  }
  if (/invalid-kaplay-solid-component|TypeError:\s*k\.solid is not a function/i.test(joined)) {
    guidance.push(
      'KAPLAY collision components: current KAPLAY does not expose `k.solid()`. Remove it from every affected `k.add([...])` array. Keep `k.area()` and use `k.body({ isStatic: true })` for static geometry or `k.body()` for dynamic actors; do not edit the vendored engine.',
    );
  }
  if (/invalid-kaplay-draw-rect-size|drawRect\(\) requires property ["']width["'] and ["']height["']/i.test(joined)) {
    guidance.push(
      'KAPLAY draw options: replace every `k.drawRect({ ..., size: k.vec2(width, height) })` with `k.drawRect({ ..., width, height })`. Inspect all custom draw methods in the affected source files because the same obsolete shape is commonly repeated.',
    );
  }
  if (/invalid-kaplay-is-ground|TypeError:\s*[A-Za-z_$][\w$]*\.isGround is not a function/i.test(joined)) {
    guidance.push(
      'KAPLAY grounded state: current body objects expose `isGrounded()`, not `isGround()`. Replace the exact unsupported call and preserve the existing jump/state logic.',
    );
  }
  if (/invalid-kaplay-is-touching|TypeError:\s*[A-Za-z_$][\w$]*\.isTouching is not a function/i.test(joined)) {
    guidance.push(
      'KAPLAY wall contacts: game objects do not expose `isTouching(side)`. Register `object.onCollide(tag, (_other, collision) => ...)` once and use `collision.isLeft()`/`collision.isRight()` to reverse horizontal movement; do not poll an unsupported method every frame.',
    );
  }
  if (/invalid-kaplay-follow-call|TypeError:\s*[A-Za-z_$][\w$]*\.follow is not a function/i.test(joined)) {
    guidance.push(
      'KAPLAY camera control: move/read the camera with `k.setCamPos(...)` and `k.getCamPos()`. Do not call `object.follow()`; `k.follow(target)` is a component placed in `k.add([...])`, not an object method.',
    );
  }
  if (/next-server-component-event-handler|Event handlers cannot be passed to Client Component props/i.test(joined)) {
    guidance.push(
      'Next server/client boundary: the named file is a Server Component but renders an `onClick`, `onSubmit`, `onChange`, or other event prop. Make the root-file fix first: move that interactive subtree into a dedicated component beginning with `"use client"`, or mark the file client-only only if it exports no metadata and imports no server-only APIs. Do not merely rename or wrap the handler.',
    );
  }
  if (/(?:font|woff2?|ttf)[^.\n]*(?:wasn't created|was not created|missing|not found)|source references [^\n]*fonts\//i.test(joined)) {
    guidance.push(
      'Missing local font: the preview build cannot fetch fonts from the internet, and a download script does not create an asset unless it was successfully run and committed. Remove the broken `@font-face`/font-file references and any font-download script, then use a strong system stack such as `Inter, ui-sans-serif, system-ui, sans-serif`. Only use `url(...)` for font files that already exist in the project.',
    );
  }
  if (/color\.toArray is not a function|setColorAt/i.test(joined)) {
    guidance.push(
      'Three.js instance color: `InstancedMesh.setColorAt(index, color)` requires a `THREE.Color`, not a numeric hex. Replace calls such as `mesh.setColorAt(i, 0xff00aa)` with `const color = new THREE.Color().setHex(0xff00aa); mesh.setColorAt(i, color);`, then set `mesh.instanceColor.needsUpdate = true`. Fix the exact call named by the runtime evidence.',
    );
  }
  if (/Requested a playable game/i.test(joined)) {
    // Game mismatch gets game repair advice — the dev-tool guidance below
    // would steer the model into bolting input panes onto a game.
    guidance.push(
      'Game: the preview failed as a game — either no <canvas> rendered, or interacting with it threw the runtime error quoted in the evidence. Fix the exact error in the named source file under src/; game logic may live in src/game.js, src/player.js, src/enemy.js, or another imported module. Known engine gotchas: NEVER pass `shape: new k.Circle(...)` to `k.area()` — plain `k.area()` derives a valid box; and call `k.drawTriangle({ p1, p2, p3, color })` with one options object, never positional vectors. Also check index.html loads the vendor engine script before the game module and window.kaplay() is called exactly once. Do not add forms, panes, or dashboard furniture.',
    );
  }
  return guidance;
}

export function defaultStarterRootTarget(warnings = []) {
  const joined = warnings.map((warning) => String(warning || '')).join('\n');
  if (/The default React starter is still the root app[^\n]*replace src\/App\.tsx/i.test(joined)) {
    return 'src/App.tsx';
  }
  const nextRoot = joined.match(/The default Next\.js starter is still the root page[^\n]*replace (app\/page\.(?:tsx|jsx))/i);
  if (nextRoot) {
    return nextRoot[1];
  }
  return null;
}

/**
 * Detect which Next.js router style a project uses by inspecting its files.
 * Returns 'pages' when pages/index.* or pages/_app.* (or the monorepo
 * apps/*\/pages/* equivalents) is present; otherwise 'app'.
 *
 * Repair reminders read this so the model gets file-list guidance that
 * matches the project on disk — without it, a pages-router project gets
 * told to fix app/layout.tsx and the agent creates the wrong files.
 */
function detectNextRouterStyle(files = []) {
  if (!Array.isArray(files) || files.length === 0) return 'app';
  const hasPages = files.some((f) => {
    const p = f && typeof f === 'object' ? f.path : f;
    if (typeof p !== 'string') return false;
    return /^pages\/(index|_app)\.(tsx|jsx|js)$/.test(p)
      || /^apps\/[^/]+\/pages\/(index|_app)\.(tsx|jsx|js)$/.test(p);
  });
  return hasPages ? 'pages' : 'app';
}

export function getScaffoldRepairReminders(session = {}, files = []) {
  const projectType = effectiveProjectType(session);

  if (projectType === 'static') {
    return [
      '**FIRST**, run `npm run codebase:check` to see exactly what drifted from the scaffold contract — that output names the broken invariant in plain English. Do this BEFORE editing anything.',
      'This is a no-build static scaffold. There is no dist/ directory and no bundler output to repair.',
      'Fix root index.html, src/**/*.js, and styles/**/*.css directly; keep native ES module imports relative or full URLs.',
      'Do not add npm dependencies, build scripts, Vite, Webpack, TypeScript source files, or JSX just to make the repair pass.',
    ];
  }

  if (projectType === 'nextjs') {
    const router = detectNextRouterStyle(files);
    const routerLine = router === 'pages'
      ? 'This is a Next.js Pages Router scaffold. There is no source index.html and no dist/ output.'
      : 'This is a Next.js App Router scaffold. There is no source index.html and no dist/ output.';
    const fixLine = router === 'pages'
      ? 'Fix pages/index.tsx, pages/_app.tsx, pages/api/* route files, components/*, or styles/* according to the error. Do NOT add app/layout.tsx or app/page.tsx — this project uses the pages router. Source-only edits flow through HMR; the platform handles verification.'
      : 'Fix app/layout.tsx, app/page.tsx, app/globals.css, components/*, or app/api/* route files according to the error. Source-only edits flow through HMR; the platform handles verification.';
    return [
      '**FIRST**, run `npm run codebase:check` to see exactly what drifted from the scaffold contract — that output names the broken invariant in plain English. Do this BEFORE editing anything.',
      '**DO NOT** run `npm run build` / `next build` / `rm -rf .next` yourself during repair. The platform will run a controlled production build and browser QA after your source edits.',
      routerLine,
      fixLine,
    ];
  }

  if (projectType === 'fullstack') {
    return [
      'This is a fullstack build. Frontend build output usually belongs under dist/ or an app-specific dist/ directory.',
      'Never edit generated dist/ files directly; fix the source files that produce them.',
      'If a backend entry is involved, keep the server entry and package scripts intact.',
    ];
  }


  if (projectType === 'built-frontend') {
    return [
      '**FIRST**, run `npm run codebase:check` to see exactly what drifted from the scaffold contract — that output names the broken invariant in plain English. Do this BEFORE editing anything.',
      'This is a Vite-style frontend scaffold. The source index.html must reference source entry files, not dist/ paths.',
      'Never edit files in dist/; it is generated by the build tool.',
      'Fix src/App.*, src/components/*, src/lib/*, styles, or the Vite source entry according to the error.',
      'For contrast repairs, search the named source classes and replace low-contrast small text like text-gray-400/text-slate-400 with stronger theme-safe foreground tokens.',
    ];
  }

  if (projectType === 'node-backend') {
    return [
      'This is a Node backend. There is no frontend dist/ or source index.html requirement.',
      'Fix the server entry, package scripts, or runtime imports according to the error.',
    ];
  }

  return [
    'Fix source files, not generated outputs.',
    'Make targeted edits based on the validation warning or build output.',
  ];
}

/**
 * Compose the repair-turn user message fed back to the agent.
 *
 * Pure function — extracted from `validateAndRepair` so it can be tested
 * directly without standing up a session, conversation, or provider. The
 * inline construction in `validateAndRepair` is replaced with a call to
 * this helper; behaviour is preserved byte-for-byte.
 *
 * @param {object} args
 * @param {object} [args.session]      - Session state (scaffoldId, projectType, ...) used to pick scaffold-aware reminders.
 * @param {Array}  [args.files]        - Project file list — used by Next.js App vs Pages router detection.
 * @param {string[]} [args.warnings]   - Validation warnings to surface to the model.
 * @param {string} [args.lastBuildError] - Sanitised tail of the most recent `npm run build` failure, if any.
 * @returns {string} The repair prompt text.
 */
export function buildRepairPrompt({
  session = {},
  files = [],
  warnings = [],
  lastBuildError = '',
} = {}) {
  const untouchedRoot = defaultStarterRootTarget(warnings);
  const missingLocalModules = warnings.some((warning) => (
    /missing-local-import|Local import ["'][^"']+["'] does not resolve|Could not load [^\n]+\(imported by/i
      .test(String(warning || ''))
  ));
  const postTimeoutRootRepair = Boolean(
    untouchedRoot
    && session?.currentRoutingReceipt?.deterministicRecovery?.reason === 'validate-files-after-model-timeout',
  );
  const salvagedSourcePaths = postTimeoutRootRepair
    ? files
      .map((file) => (typeof file === 'string' ? file : file?.path))
      .filter((filePath) => typeof filePath === 'string'
        && /^(?:app|components|pages|src)\//.test(filePath)
        && filePath !== untouchedRoot)
      .slice(0, 40)
    : [];
  const browserSourceFirst = warnings.some((warning) => (
    /\bbrowser-(?:runtime|content|interaction|layout-quality|contrast|route|jsonld|seo|accessibility)-error\b/i
      .test(String(warning || ''))
  ));
  const skipScaffoldCheck = Boolean(untouchedRoot || browserSourceFirst || missingLocalModules);
  const warningList = warnings.map((w, i) => `${i + 1}. ${w}`).join('\n');
  const buildErrCtx = lastBuildError
    ? `\n\nThe last \`npm run build\` output was:\n\`\`\`\n${lastBuildError}\n\`\`\`\n`
    : '';
  const repairReminders = getScaffoldRepairReminders(session, files)
    .filter((line) => !skipScaffoldCheck || !line.includes('npm run codebase:check'))
    .map((line) => `- ${line}`)
    .join('\n');
  const targetedGuidance = buildRepairEvidenceGuidance(warnings)
    .map((line) => `- ${line}`)
    .join('\n');
  const repairDirective = untouchedRoot
    ? `ROOT REPLACEMENT FIRST: the platform already identified and inspected the exact untouched scaffold invariant, so skip \`npm run codebase:check\` for this repair. Replace \`${untouchedRoot}\` as your first source edit. Do not read, search, run commands, or explain first: call \`write_file\` now for \`${untouchedRoot}\` with a complete, self-contained requested root, then stop so the platform can validate it and use the remaining bounded repair slot for any newly exposed compile error.${postTimeoutRootRepair ? ' The timed-out build already created the source inventory listed below; preserve that work while wiring the requested experience through the root.' : ''} The platform handles verification after your source-only edits.`
    : browserSourceFirst
      ? 'BROWSER-EVIDENCE SOURCE FIX FIRST: the browser already reproduced and named the user-visible failure, so skip `npm run codebase:check` for this repair. Make the source edit named by TARGETED QA GUIDANCE before running any command. After the named source edit is complete, stop immediately: do not run full lint, perform style cleanup, or touch unrelated files. The platform handles verification after your source-only edits.'
    : missingLocalModules
      ? 'MISSING MODULES WRITE FIRST: the scaffold check already supplied the complete unresolved-import list, so skip `npm run codebase:check` and unrelated reads. If the exported APIs are not already present in context, use at most one parallel read of the importer and its existing store/types, then immediately create every named module in one parallel `write_file` batch. Each module must implement the requested experience using the existing data and state APIs; do not add placeholders merely to satisfy imports. The platform handles verification after your source writes.'
    : `DIAGNOSTIC FIRST: read the IMPORTANT REMINDERS below — the first item names a check command (\`npm run codebase:check\`) that tells you exactly what drifted from the scaffold contract. Run it before editing. Then make targeted fixes — don't rewrite files from scratch, don't run \`npm run build\` / \`next build\` / \`rm -rf .next\` if the reminders forbid them. The platform handles verification after your source-only edits.`;
  const salvageInventory = salvagedSourcePaths.length > 0
    ? `\n\nPOST-TIMEOUT SALVAGED SOURCE INVENTORY:\n${salvagedSourcePaths.map((filePath) => `- ${filePath}`).join('\n')}`
    : '';
  return `The build just completed but validation found these issues:\n\n${warningList}${buildErrCtx}${targetedGuidance ? `\n\nTARGETED QA GUIDANCE:\n${targetedGuidance}` : ''}${salvageInventory}\n\n${repairDirective}\n\nYou must make at least one source edit that directly addresses the warning before replying. A text-only explanation or completion claim does not repair the build and will fail QA.\n\nIMPORTANT REMINDERS:\n${repairReminders}`;
}
