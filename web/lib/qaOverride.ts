/**
 * QA token override policy (B11).
 *
 * The QA token (`?token=` / codebase-qa-token cookie) grants testers full
 * access to auth-gated routes and bypasses rate/credit/turn limits. That power
 * makes it password-equivalent, so production must not enable it merely because
 * `QA_TOKEN` happens to be set. These pure helpers are the single source of
 * truth for the policy; `middleware.ts` uses them on every request.
 *
 * Multi-export module (like lib/seo/redirect) so it imports cleanly into the
 * Edge middleware — unlike the single-export helpers that hit the Turbopack
 * edge-resolution bug.
 */

// Reject trivially short/guessable QA tokens so a weak value can't be set by
// accident and brute-forced into a bypass.
export const QA_TOKEN_MIN_LENGTH = 16;

/**
 * Whether the QA override is permitted in this environment at all. Always on
 * outside production; in production it requires a deliberate QA_ALLOW_IN_PROD
 * opt-in so QA_TOKEN alone can never silently open a bypass.
 */
export function isQaOverrideEnabled(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  allowInProd: string | undefined = process.env.QA_ALLOW_IN_PROD,
): boolean {
  if (nodeEnv !== 'production') return true;
  return allowInProd === 'true';
}

/** Parse the comma-separated QA_TOKEN env into the set of accepted tokens. */
export function parseQaTokens(raw: string | undefined = process.env.QA_TOKEN): string[] {
  return (raw || '')
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t.length >= QA_TOKEN_MIN_LENGTH);
}

/**
 * Does `presentedToken` activate a QA override right now? Combines the
 * environment gate with a constant-set membership check.
 */
export function isQaOverrideActive(
  presentedToken: string | null | undefined,
  opts: { nodeEnv?: string; allowInProd?: string; tokenEnv?: string } = {},
): boolean {
  if (!isQaOverrideEnabled(opts.nodeEnv, opts.allowInProd)) return false;
  if (!presentedToken) return false;
  return parseQaTokens(opts.tokenEnv).includes(presentedToken);
}
