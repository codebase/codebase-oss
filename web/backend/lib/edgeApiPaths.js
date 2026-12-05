/**
 * Which requests are "/api" traffic, whichever form they arrive in.
 *
 * The production edge forwards codebase.design/api/v1/* unchanged but strips
 * /api from every other /api/* request, so Express sees /api/credentials as
 * /credentials. Middleware mounted on '/api/...' therefore never ran for edge
 * traffic. This maps a stripped path back to its /api form so the rate
 * limiters and identity resolver in app.js cover both.
 *
 * Only the stripped forms of what '/api/' covers today are listed: the
 * dedicated limiter mounts and the routes registered under a literal /api/
 * prefix (tests/edgeStrippedRoutes.test.ts keeps those dual-registered).
 * Routes that exist only in stripped form (/project/*, /sessions/*, /oauth/*,
 * /billing/*, /trpc, ...) were never under the /api/ limiters; they get the
 * app buckets through appRateLimitFamily below instead of this mapping.
 * Preview and asset paths (/gallery-preview/*, preview-readiness and
 * preview-token polling) stay unlimited on purpose.
 */
const STRIPPED_API_PREFIXES = [
  // Dedicated limiter mounts in app.js
  '/mcp',
  '/referrals',
  '/sessions/save',
  // Routes registered as both '/api/<x>' and '/<x>'
  '/settings',
  '/user/ensure',
  '/invites',
  '/cost-estimate',
  '/credentials',
  '/deploy',
  '/domains',
  '/enhance-prompt',
  '/published-analytics',
  '/skills',
  '/media',
  '/push',
  '/glue/starter-prompts',
  '/gallery-meta',
  '/project/import-github',
];

const STRIPPED_API_PATTERNS = [
  /^\/oauth\/[^/]+\/(?:start|callback)$/,
  /^\/workspace\/[^/]+\/share(?:\/|$)/,
  /^\/projects\/[^/]+\/secrets(?:\/|$)/,
  /^\/project\/[^/]+\/session$/,
];

/** Express mount semantics: the path is the mount or below it. */
export function isUnderMount(path, mount) {
  const base = mount.replace(/\/+$/, '');
  return path === base || path.startsWith(`${base}/`);
}

/**
 * The /api/... form of a request path, or null when the path is not API
 * traffic in either form.
 */
export function canonicalApiPath(rawPath) {
  const path = String(rawPath || '').split('?')[0];
  if (isUnderMount(path, '/api')) return path;
  const stripped = STRIPPED_API_PREFIXES.some((prefix) => isUnderMount(path, prefix))
    || STRIPPED_API_PATTERNS.some((pattern) => pattern.test(path));
  return stripped ? `/api${path}` : null;
}

/**
 * Route families that only ever existed in stripped form, so no '/api/...'
 * limiter reached them. app.js charges them to one of the app buckets, in
 * either form, and never to the global catch-all as well.
 */
const APP_PREFIXES = [
  '/project',
  '/projects',
  '/sessions',
  '/favorites',
  '/billing',
  '/oauth',
  '/inference',
  '/cli',
  '/agent',
  '/admin',
  '/auth/wallet',
  '/email',
  '/api-docs',
  '/trpc',
];

// Unlimited on purpose: Stripe must always reach the webhook, /oauth/token
// has its own client rules, and the preview token/readiness pair is how an
// open workspace waits for its iframe.
const APP_EXEMPT = [
  /^\/billing\/webhook$/,
  /^\/oauth\/token$/,
  /^\/project\/[^/]+\/preview-(?:token|readiness)$/,
];

// Every handler on these paths already runs its own route-level limiter;
// an app bucket on top would charge the request twice.
const ROUTE_LIMITED = [
  /^\/oauth\/(?:register|revoke|device\/code)$/,
  /^\/inference\/(?:chat|chat\/completions|v1\/messages|messages)$/,
  /^\/billing\/(?:checkout|topup|portal)$/,
  /^\/auth\/wallet\/(?:nonce|verify)$/,
  /^\/project\/[^/]+\/generate-image$/,
];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function strippedForm(rawPath) {
  const path = String(rawPath || '').split('?')[0];
  return isUnderMount(path, '/api') ? path.slice('/api'.length) : path;
}

/** Exempt from every app-level limiter, the global catch-all included. */
export function isRateLimitExempt(rawPath) {
  const stripped = strippedForm(rawPath);
  return APP_EXEMPT.some((pattern) => pattern.test(stripped));
}

/**
 * The app bucket ('app.read' or 'app.write') a request is charged to, or
 * null when an existing limiter owns it, it is exempt, or it is not an app
 * path in either form.
 */
export function appRateLimitFamily(rawPath, method = 'GET') {
  if (isUnderMount(String(rawPath || '').split('?')[0], '/api/v1')) return null;
  const stripped = strippedForm(rawPath);
  if (!APP_PREFIXES.some((prefix) => isUnderMount(stripped, prefix))) return null;
  if (canonicalApiPath(stripped)) return null;
  if (APP_EXEMPT.some((pattern) => pattern.test(stripped))) return null;
  if (ROUTE_LIMITED.some((pattern) => pattern.test(stripped))) return null;
  return READ_METHODS.has(String(method).toUpperCase()) ? 'app.read' : 'app.write';
}
