/**
 * Express Application Setup
 *
 * Creates the Express app with middleware.
 * Routes and WebSocket are attached externally.
 */
import express from 'express';
import cors from 'cors';
import { rateLimit } from './middleware/rateLimit.js';
import { resolveRateLimitIdentity } from './middleware/requestIdentity.js';
import { existsSync } from 'fs';
import { config } from 'dotenv';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { randomUUID } from 'crypto';
import { withRequestContext } from './lib/logger.js';
import {
  appRateLimitFamily,
  canonicalApiPath,
  isRateLimitExempt,
  isUnderMount,
} from './lib/edgeApiPaths.js';
import publishedSiteRoutes from './routes/publishedSites.js';
import previewHostRoutes from './routes/previewHost.js';
import { galleryHostRoutes } from './routes/galleryPreview.js';

// __dirname for ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load environment variables from frontend .env files (single config source)
const envCandidates = [
  join(__dirname, '..', '.env.local'),
  join(__dirname, '..', '.env'),
  join(__dirname, '.env.local'),
  join(__dirname, '.env'),
];

envCandidates.forEach((candidate) => {
  if (existsSync(candidate)) {
    config({ path: candidate, override: false });
    console.log(`Loaded env from: ${candidate}`);
  }
});

const app = express();

// Trust first proxy (nginx/cloudflare) so rate limiter + req.ip work correctly
app.set('trust proxy', 1);

// Published user apps live on an isolated registrable domain and need their
// assets served before the Codebase API CORS, JSON, and rate-limit stack.
app.use(publishedSiteRoutes);
// Live previews on p-<projectId>.<PREVIEW_DOMAIN> are untrusted generated code
// on their own origin; they bypass the platform stack for the same reason.
app.use(previewHostRoutes);
app.use(galleryHostRoutes);

// CORS: restrict to known frontend origins.
const frontendPort = process.env.FRONTEND_PORT || '3000';
const backendPort = process.env.PORT || '3001';
const publicBackendHost = process.env.PUBLIC_BACKEND_HOST || 'api.codebase.design';

function splitOrigins(value) {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function isLocalCorsOrigin(origin) {
  try {
    const url = new URL(origin);
    return url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '::1';
  } catch {
    return false;
  }
}

export function buildDefaultCorsOrigins({
  nodeEnv = process.env.NODE_ENV,
  frontendPort: fp = frontendPort,
  backendPort: bp = backendPort,
  publicHost = publicBackendHost,
  configuredOrigins = process.env.CORS_ORIGINS,
} = {}) {
  const productionOrigins = [
    'https://codebase.design',
    'https://app.codebase.design',
    'https://settings.codebase.design',
    'https://docs.codebase.design',
    `https://${publicHost}`,
  ];
  const devOrigins = [
    `http://localhost:${fp}`,
    `http://127.0.0.1:${fp}`,
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:3002',
    'http://127.0.0.1:3002',
    `http://localhost:${bp}`,
    `http://127.0.0.1:${bp}`,
    'https://staging.codebase.design',
  ];
  const configured = splitOrigins(configuredOrigins);
  const base = nodeEnv === 'production'
    ? [...productionOrigins, ...configured]
    : [...productionOrigins, ...devOrigins, ...configured];

  return [...new Set(base)].filter((origin) => nodeEnv !== 'production' || !isLocalCorsOrigin(origin));
}

const ALLOWED_ORIGINS = buildDefaultCorsOrigins();

export function isOriginAllowed(origin) {
  if (!origin) return true;
  return ALLOWED_ORIGINS.includes(origin);
}

// Strict CORS for the API surface: only allowlisted app origins, and reject
// anything else outright.
const strictCorsOptions = {
  origin: (origin, callback) => {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`CORS blocked: ${origin}`));
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'X-API-Key', 'X-User-Id', 'X-Trpc-Source', 'Trpc-Accept', 'X-Admin-Token'],
};

// Preview asset routes serve the user's OWN sandboxed app into an iframe.
// They must NOT be gated by the API origin allowlist: ES-module scripts are
// fetched with an Origin header (CORS mode), and the build's preview validator
// loads the preview from http://127.0.0.1:3001 — an origin that is never
// allowlisted in production. Gating these threw `CORS blocked` (HTTP 500) on
// every module asset, failing validation and rolling back otherwise-good
// builds. Reflect any origin for preview asset paths instead.
const PREVIEW_CORS_PREFIXES = ['/preview/', '/api/preview/', '/gallery-preview/'];
const previewCorsOptions = {
  origin: true,
  methods: ['GET', 'HEAD', 'OPTIONS'],
};

// Every published site sends its pageview beacon here from its own origin
// (<id>.codebase.guru or a custom domain), credential-free. The strict
// allowlist refused all of them, so no pageview was ever recorded.
// Both forms: codebase.design/api/* arrives with /api stripped by the edge.
const PUBLIC_BEACON_PATHS = new Set([
  '/api/published-analytics/pageview',
  '/published-analytics/pageview',
]);
const publicBeaconCorsOptions = {
  origin: true,
  credentials: false,
  methods: ['POST', 'OPTIONS'],
};

// OAuth endpoints an MCP client calls itself (RFC 7591 registration, the
// token exchange). They take no cookies, and browser-based MCP clients call
// them from their own origin.
const PUBLIC_OAUTH_PATHS = new Set([
  '/api/oauth/register',
  '/oauth/register',
  '/api/oauth/token',
  '/oauth/token',
]);

export function corsOptionsFor(path = '') {
  if (PUBLIC_BEACON_PATHS.has(path) || PUBLIC_OAUTH_PATHS.has(path)) return publicBeaconCorsOptions;
  if (PREVIEW_CORS_PREFIXES.some((prefix) => path.startsWith(prefix))) return previewCorsOptions;
  return strictCorsOptions;
}

app.use(cors((req, callback) => callback(null, corsOptionsFor(req.path || ''))));

// Correlation-ID middleware. Reads an incoming X-Correlation-Id (or
// X-Request-Id) so upstream identifiers flow end-to-end, generates one
// otherwise, echoes it on the response, and wraps the handler chain in
// a logger AsyncLocalStorage scope so every log line carries it.
// sessionId is populated by route-level middleware when it can authenticate
// the caller — we only anchor the correlation ID here.
app.use((req, res, next) => {
  const incoming = req.header('x-correlation-id') || req.header('x-request-id');
  const correlationId = (incoming && /^[A-Za-z0-9._-]{1,128}$/.test(incoming))
    ? incoming
    : randomUUID();
  req.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);
  withRequestContext({ correlationId }, () => next());
});

// Stripe verifies signatures against the exact request bytes. Capture those
// bytes here, before any route module gets a chance to run its own broad JSON
// parser. Marking the request parsed also prevents later express.json()
// middleware from replacing the Buffer with an object.
const jsonParser = express.json({ limit: '1mb' });
const stripeWebhookParser = express.raw({ type: 'application/json', limit: '1mb' });
app.use((req, res, next) => {
  const path = (req.originalUrl || req.url || req.path || '').split('?')[0];
  if (path === '/billing/webhook' || path === '/api/billing/webhook') {
    return stripeWebhookParser(req, res, next);
  }
  return jsonParser(req, res, next);
});

// Rate limiting: plan-tier-aware token-bucket. Low-volume families persist to
// Convex; the global catch-all and build polling keep process-local buckets.
// Replaces flat express-rate-limit with per-user identity + plan tier budgets.
// DEFAULT_LIMITS (anon 20/min, free 60/min, starter 180/min, builder 360/min,
// pro unlimited) are defined in middleware/rateLimit.js.
//
// IMPORTANT: More-specific path limiters MUST come before the global /api/
// catch-all, otherwise the global limiter runs first and denies the request
// before the specific one is reached.
//
// Route auth runs after every limiter, so resolve who the caller is first
// (verified token / session cookie, no DB) — otherwise signed-in users are
// bucketed as anonymous IPs.
//
// The edge strips /api from every /api/* request except /api/v1/*, so the
// '/api/...' mounts below go through forApi(), which also matches the
// stripped form (lib/edgeApiPaths.js). /api/v1 mounts need no mapping.
function forApi(mount, middleware) {
  return (req, res, next) => {
    const apiPath = canonicalApiPath(req.path);
    return apiPath && isUnderMount(apiPath, mount) ? middleware(req, res, next) : next();
  };
}

app.use((req, res, next) => (
  (canonicalApiPath(req.path) || appRateLimitFamily(req.path, req.method)) && !isRateLimitExempt(req.path)
    ? resolveRateLimitIdentity(req, res, next)
    : next()
));

// Deploy traffic is mostly status polling and history reads, and this bucket
// runs before requireApiKey, so every agent lands in the anonymous tier keyed
// by IP. Keep it loose; publish, rollback and unpublish are limited per route
// after authentication (routes/v1/deploys.js, deploys.create).
app.use('/api/v1/deploys', rateLimit({
  family: 'deploys',
  store: 'memory',
  limits: {
    anon:    { capacity: 120, refillPerSec: 120 / 60 },
    free:    { capacity: 120, refillPerSec: 120 / 60 },
    starter: { capacity: 240, refillPerSec: 240 / 60 },
    builder: { capacity: 480, refillPerSec: 480 / 60 },
    pro:     { capacity: -1,  refillPerSec: -1 },
  },
}));

// Build clients poll status while work is running. Two concurrent builds at a
// two-second interval exceed the global anonymous 20/min bucket even though
// every v1 build route authenticates the caller. Keep creation separately
// constrained by routes/v1/builds.js while allowing normal status traffic.
app.use('/api/v1/builds', rateLimit({
  family: 'builds.api',
  store: 'memory',
  limits: {
    anon:    { capacity: 180, refillPerSec: 180 / 60 },
    free:    { capacity: 240, refillPerSec: 240 / 60 },
    starter: { capacity: 360, refillPerSec: 360 / 60 },
    builder: { capacity: 600, refillPerSec: 600 / 60 },
    pro:     { capacity: -1,  refillPerSec: -1 },
  },
}));

// Hosted MCP transport. One agent session is several JSON-RPC POSTs
// (initialize, tools/list, each call), and every tool call is also charged
// to its own /api/v1 family on the loopback request it makes, so this bucket
// only bounds the protocol chatter.
app.use(forApi('/api/mcp', rateLimit({
  family: 'mcp',
  store: 'memory',
  limits: {
    anon:    { capacity: 120, refillPerSec: 120 / 60 },
    free:    { capacity: 120, refillPerSec: 120 / 60 },
    starter: { capacity: 240, refillPerSec: 240 / 60 },
    builder: { capacity: 480, refillPerSec: 480 / 60 },
    pro:     { capacity: -1,  refillPerSec: -1 },
  },
})));

// Generous bucket for referral endpoints — the settings page fires 5 reads
// on every load, so the default 20/min anon bucket drains immediately.
app.use(forApi('/api/referrals/', rateLimit({
  family: 'referrals',
  limits: {
    anon:    { capacity: 60,  refillPerSec: 60 / 60 },
    free:    { capacity: 120, refillPerSec: 120 / 60 },
    starter: { capacity: 300, refillPerSec: 300 / 60 },
    builder: { capacity: 300, refillPerSec: 300 / 60 },
    pro:     { capacity: -1,  refillPerSec: -1 },
  },
})));

// Stricter bucket for session save (expensive Convex writes)
app.use(forApi('/api/sessions/save', rateLimit({
  family: 'session.save',
  limits: {
    anon:    { capacity: 5,  refillPerSec: 5 / 60 },
    free:    { capacity: 10, refillPerSec: 10 / 60 },
    starter: { capacity: 30, refillPerSec: 30 / 60 },
    builder: { capacity: 60, refillPerSec: 60 / 60 },
    pro:     { capacity: -1, refillPerSec: -1 },
  },
})));

// Workspace, session, project and account routes that exist only in stripped
// form, tRPC included (lib/edgeApiPaths.js appRateLimitFamily). Sized at 5x
// or more of the busiest realistic user, measured from the frontend's
// pollers: three workspace tabs building at once plus a settings tab peak
// near 80 reads and 85 writes a minute (tests/appRateLimits.test.ts). Plan
// is not known before route auth, so every signed-in caller gets the same
// bucket and it has to fit a pro user too.
export const APP_READ_LIMITS = {
  anon:    { capacity: 120,  refillPerSec: 120 / 60 },
  free:    { capacity: 600,  refillPerSec: 600 / 60 },
  starter: { capacity: 600,  refillPerSec: 600 / 60 },
  builder: { capacity: 600,  refillPerSec: 600 / 60 },
  pro:     { capacity: -1,   refillPerSec: -1 },
};
export const APP_WRITE_LIMITS = {
  anon:    { capacity: 60,  refillPerSec: 60 / 60 },
  free:    { capacity: 500, refillPerSec: 500 / 60 },
  starter: { capacity: 500, refillPerSec: 500 / 60 },
  builder: { capacity: 500, refillPerSec: 500 / 60 },
  pro:     { capacity: -1,  refillPerSec: -1 },
};
const appLimiters = {
  'app.read': rateLimit({ family: 'app.read', store: 'memory', limits: APP_READ_LIMITS }),
  'app.write': rateLimit({ family: 'app.write', store: 'memory', limits: APP_WRITE_LIMITS }),
};
app.use((req, res, next) => {
  const family = appRateLimitFamily(req.path, req.method);
  return family ? appLimiters[family](req, res, next) : next();
});

const DEDICATED_API_RATE_LIMIT_PREFIXES = [
  '/api/v1/deploys',
  '/api/v1/builds',
  '/api/v1/search',
  '/api/referrals/',
  '/api/sessions/save',
  '/api/mcp',
];

export function hasDedicatedApiRateLimit(req) {
  const rawPath = req?.originalUrl || req?.url || '';
  if (appRateLimitFamily(rawPath, req?.method)) return true;
  const apiPath = canonicalApiPath(rawPath);
  return !!apiPath && DEDICATED_API_RATE_LIMIT_PREFIXES.some((prefix) => isUnderMount(apiPath, prefix));
}

// Catch-all only: requests covered by a dedicated limiter above must not also
// consume the global bucket or the lower global ceiling silently wins.
const globalApiRateLimit = rateLimit({ family: 'api', store: 'memory' });
app.use(forApi('/api/', (req, res, next) => {
  if (hasDedicatedApiRateLimit(req) || isRateLimitExempt(req.path)) return next();
  return globalApiRateLimit(req, res, next);
}));

export default app;
