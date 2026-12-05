/**
 * Single source of truth for classifying tool results (audit A3).
 *
 * The loop and the governor previously used different definitions —
 * `startsWith('Error:')` vs `/^error\b/i` — so failed shell commands (which
 * end with an `Exit code:` trailer, no prefix) were invisible to the loop's
 * consecutive-failure counter, freeform handler errors (`Error writing x:`)
 * were invisible too, and guard refusals counted as successes. Both consumers
 * now import from here; changing what "failure" means is one edit, in one
 * place, with one test file.
 */

export function isToolFailure(output) {
  if (typeof output !== 'string') return output == null;
  const text = output.trimStart();
  // Framework prefix ("Error: ..."), freeform handler errors
  // ("Error writing x: ..."), and guard refusals ("REFUSED: ...").
  if (/^(?:Error|REFUSED)\b/i.test(text)) return true;
  // Shell timeout surface.
  if (/^Command timed out\b/m.test(text)) return true;
  // Shell non-zero exit: the authoritative signal for shell — output is raw
  // stdout/stderr with a trailer, never an Error prefix.
  if (/\nExit code: (?:[1-9]\d*|SIG[A-Z]+)\b/.test(output)) return true;
  return false;
}

/**
 * Commands that legitimately repeat after each edit (compilers, linters,
 * test runners, the scaffold check). One regex — the loop's repetition
 * exemption and the governor's non-progress classifier must agree on it.
 */
export const VERIFICATION_CMD_RE =
  /(npm (run )?(build|test|lint|typecheck|check|codebase:check)|pnpm (run )?(test|lint|typecheck|check)|yarn (test|lint|typecheck|check)|bun test|deno (check|test)|next build|\btsc\b|npx tsc|\beslint\b|vitest|jest|playwright|codebase-check)/i;
