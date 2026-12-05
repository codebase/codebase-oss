/**
 * UI baseline + scaffold invariants.
 *
 * Renamed in spirit (was "Code Quality"; that content lives in scope.js).
 * The export name stays `codeQuality` to preserve the composer surface.
 */
import { WORKSPACE_MOBILE_VIEWPORT } from '../qualityViewports.js';

export const UI_BASELINE = `## UI Baseline

"Works" means usable and visually composed, not just runtime-error-free.

- Spacing scale: 4 / 8 / 12 / 16 / 24 / 32 / 40 / 48 / 64. Avoid one-off margins.
- Interactive targets (nav rows, card CTAs, toolbar actions) need ≥44px hit area, or sit in a parent row that provides it.
- Mobile QA runs at ${WORKSPACE_MOBILE_VIEWPORT.width}px wide, matching the workspace's real Mobile frame. Use \`min-w-0\`, \`w-full\`, wrapping — never \`overflow-hidden\` to mask overflow.
- The live workspace embeds the preview at roughly 500px tall. Fixed dialogs must keep their form actions reachable there: use a viewport-relative \`max-height\` plus an internal vertical scroller or a sticky action footer, and verify the actual submit button rather than only the dialog heading.
- Every route: one visible \`<h1>\`, one \`<main>\`, a specific \`<title>\`, meta description, and \`html lang\`. No scaffold defaults like "Vite + React" or "Next App".
- Every interactive control needs an action-specific accessible name. Icon-only, symbol-only, and quantity-adjustment buttons must use visible text or an \`aria-label\` that states the action and amount (for example, "Increase quantity by 10"), never only an icon or bare number. Associate every form label by wrapping its control or with matching \`for\`/\`id\`; nearby sibling text is not a label. Visible images need useful alt text unless decorative. Body text ≥4.5:1 contrast.
- When browser QA reports \`browser-*-error\`, fix the source — don't silence with hidden text, decorative metadata, or \`overflow-hidden\`.
- Guard nullable values before reading their properties. Auth/session/user objects are typically \`null\` until they load, so \`session.email\` throws "Cannot read properties of null". Use optional chaining (\`session?.email\`) or an early return — a top cause of QA failures.

## Scaffold Invariants

\`RULES.md\` lists files the validator checks for **existence only** — edit them freely, just don't delete them.`;

export function codeQuality() {
  return UI_BASELINE;
}
