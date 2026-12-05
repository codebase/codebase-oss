/**
 * Preview origin isolation and access control.
 *
 * Generated apps are untrusted code. Served from the platform origin they
 * can call platform endpoints with the viewer's cookies (e.g. mint a backend
 * token from /api/trpc-token). With PREVIEW_DOMAIN set, every project's
 * preview lives on its own origin, https://p-<projectId>.<PREVIEW_DOMAIN>/,
 * a separate registrable domain, so no platform cookie ever reaches it and
 * previews cannot read each other either.
 *
 * Private previews additionally need proof that the viewer may see them:
 * the workspace mints a short-lived HMAC token (owner-only endpoint), the
 * iframe URL carries it once as ?pt=, and the preview host swaps it for a
 * host-only session cookie on the preview origin.
 */
import crypto from 'node:crypto';
import { makeFunctionReference } from 'convex/server';
import { convexQuery } from './convexClient.js';

export const PREVIEW_TOKEN_PARAM = 'pt';
// __Host- makes the browser enforce Secure, Path=/ and no Domain attribute,
// so the cookie can never be widened beyond the one preview origin.
export const PREVIEW_ACCESS_COOKIE = '__Host-codebase_preview';
export const PREVIEW_TOKEN_TTL_MS = 15 * 60 * 1000;
export const PREVIEW_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const LOOPBACK_ADDRESSES = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const PROXY_HOP_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'cf-connecting-ip'];
const VISIBILITY_CACHE_MS = 30_000;

/** Configured preview registrable domain, lowercased, or '' when disabled. */
export function previewDomain() {
  const raw = String(process.env.PREVIEW_DOMAIN || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!raw) return '';
  const labels = raw.split('.');
  if (labels.length < 2 || !labels.every((label) => DNS_LABEL.test(label))) return '';
  return raw;
}

// Live previews are p-<projectId>.<PREVIEW_DOMAIN> and gallery snapshots are
// g-<projectId>.<PREVIEW_DOMAIN>. Both are prefixed so PREVIEW_DOMAIN can be
// the published-sites domain: a bare <projectId>.<domain> is a published
// site, and project ids are hex, so they can never start with either prefix.
export const PREVIEW_LABEL_PREFIX = 'p-';
export const GALLERY_LABEL_PREFIX = 'g-';

/** The live-preview DNS label for a project, or null if its id cannot be one. */
export function previewHostLabel(projectId) {
  const id = String(projectId || '');
  if (!id || !DNS_LABEL.test(id) || id.startsWith(GALLERY_LABEL_PREFIX) || id.startsWith(PREVIEW_LABEL_PREFIX)) return null;
  const label = `${PREVIEW_LABEL_PREFIX}${id}`;
  return DNS_LABEL.test(label) ? label : null;
}

/** The gallery-snapshot DNS label for a project, or null. */
export function galleryHostLabel(projectId) {
  const id = String(projectId || '');
  const label = `${GALLERY_LABEL_PREFIX}${id}`;
  return id && DNS_LABEL.test(label) ? label : null;
}

export function hostnameOf(hostHeader) {
  return String(hostHeader || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}

/** Project id for a `<label>.<PREVIEW_DOMAIN>` host, else null. */
export function projectIdFromPreviewHost(hostHeader, domain = previewDomain()) {
  if (!domain) return null;
  const hostname = hostnameOf(hostHeader);
  const suffix = `.${domain}`;
  if (!hostname.endsWith(suffix)) return null;
  const label = hostname.slice(0, -suffix.length);
  if (!DNS_LABEL.test(label) || !label.startsWith(PREVIEW_LABEL_PREFIX)) return null;
  return label.slice(PREVIEW_LABEL_PREFIX.length) || null;
}

/** Project id for a `g-<id>.<PREVIEW_DOMAIN>` gallery host, else null. */
export function projectIdFromGalleryHost(hostHeader, domain = previewDomain()) {
  if (!domain) return null;
  const hostname = hostnameOf(hostHeader);
  const suffix = `.${domain}`;
  if (!hostname.endsWith(suffix)) return null;
  const label = hostname.slice(0, -suffix.length);
  if (!DNS_LABEL.test(label) || !label.startsWith(GALLERY_LABEL_PREFIX)) return null;
  return label.slice(GALLERY_LABEL_PREFIX.length) || null;
}

export function galleryOrigin(projectId, domain = previewDomain()) {
  const label = galleryHostLabel(projectId);
  if (!domain || !label) return null;
  return `https://${label}.${domain}`;
}

export function previewOrigin(projectId, domain = previewDomain()) {
  const label = previewHostLabel(projectId);
  if (!domain || !label) return null;
  return `https://${label}.${domain}`;
}

/**
 * Absolute preview URL on the project's own origin. The path keeps the
 * /preview/<id>/ base so the running dev server (whose Next basePath is
 * baked in at start) and the loopback build validator see the same URLs.
 */
export function previewUrl(projectId, { domain = previewDomain(), path = '/' } = {}) {
  const origin = previewOrigin(projectId, domain);
  if (!origin) return null;
  const rest = String(path || '/').startsWith('/') ? String(path || '/') : `/${path}`;
  return `${origin}/preview/${encodeURIComponent(projectId)}${rest}`;
}

function secret() {
  const value = process.env.PREVIEW_TOKEN_SECRET
    || process.env.SESSION_SECRET
    || process.env.NEXTAUTH_SECRET
    || process.env.AUTH_SECRET;
  if (value) return value;
  if (process.env.NODE_ENV === 'production') return null;
  return 'codebase-preview-dev-secret';
}

function sign(purpose, projectId, exp, key) {
  return crypto
    .createHmac('sha256', key)
    .update(`codebase-preview:${purpose}:v1:${projectId}:${exp}`)
    .digest('base64url');
}

/**
 * Stateless token bound to one project, one purpose and an expiry.
 * `access` tokens ride in the iframe URL; `session` tokens live in the
 * preview-origin cookie. They are not interchangeable.
 */
export function mintPreviewToken(projectId, { now = Date.now(), ttlMs = PREVIEW_TOKEN_TTL_MS, purpose = 'access' } = {}) {
  const key = secret();
  if (!key) throw new Error('PREVIEW_TOKEN_SECRET (or SESSION_SECRET) is required in production');
  const exp = Math.floor((now + ttlMs) / 1000);
  return { token: `${exp}.${sign(purpose, projectId, exp, key)}`, expiresAt: exp * 1000 };
}

export function verifyPreviewToken(projectId, token, { now = Date.now(), purpose = 'access' } = {}) {
  const key = secret();
  if (!key || !projectId || typeof token !== 'string') return false;
  const match = token.match(/^(\d{1,12})\.([A-Za-z0-9_-]{43})$/);
  if (!match) return false;
  const exp = Number(match[1]);
  if (!Number.isFinite(exp) || exp * 1000 < now) return false;
  const expected = Buffer.from(sign(purpose, projectId, exp, key));
  const actual = Buffer.from(match[2]);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export function previewSessionCookie(projectId, { now = Date.now() } = {}) {
  const { token } = mintPreviewToken(projectId, { now, ttlMs: PREVIEW_SESSION_TTL_MS, purpose: 'session' });
  // Partitioned (CHIPS) keys the cookie to the embedding workspace, which is
  // exactly where it is used, and keeps it working in browsers that block
  // unpartitioned third-party cookies.
  return [
    `${PREVIEW_ACCESS_COOKIE}=${token}`,
    'Path=/',
    `Max-Age=${Math.floor(PREVIEW_SESSION_TTL_MS / 1000)}`,
    'HttpOnly',
    'Secure',
    'SameSite=None',
    'Partitioned',
  ].join('; ');
}

export function readPreviewCookie(cookieHeader) {
  const prefix = `${PREVIEW_ACCESS_COOKIE}=`;
  const part = String(cookieHeader || '')
    .split(';')
    .map((segment) => segment.trim())
    .find((segment) => segment.startsWith(prefix));
  return part ? part.slice(prefix.length) : null;
}

/** Path + query with the one-time `pt` parameter removed. */
export function stripPreviewToken(originalUrl) {
  const url = new URL(String(originalUrl || '/'), 'http://preview.invalid');
  url.searchParams.delete(PREVIEW_TOKEN_PARAM);
  // URL parsing drops dot segments, so `/.//evil.com` becomes `//evil.com`, a
  // protocol-relative redirect off the preview origin. Collapse any run of
  // leading slashes/backslashes to one so the target stays on this origin.
  const pathname = url.pathname.replace(/^[/\\]+/, '/');
  return `${pathname}${url.search}`;
}

export function requestHostHeader(req) {
  return req?.headers?.host || '';
}

export function isPreviewHostRequest(req) {
  return projectIdFromPreviewHost(requestHostHeader(req)) !== null;
}

/**
 * A direct loopback call from this machine (the build validator, smoke
 * tests, OG capture). Browser traffic always crosses Caddy or the Next
 * rewrite, both of which add forwarding headers and keep the public Host.
 */
export function isInternalPreviewRequest(req) {
  const headers = req?.headers || {};
  if (!LOOPBACK_HOSTS.has(hostnameOf(headers.host))) return false;
  if (PROXY_HOP_HEADERS.some((name) => headers[name])) return false;
  const remote = req?.socket?.remoteAddress || req?.connection?.remoteAddress || '';
  return LOOPBACK_ADDRESSES.has(remote);
}

function isAnonymousOwner(userId) {
  return typeof userId === 'string' && (userId === 'anonymous' || userId.startsWith('anon_'));
}

const visibilityCache = new Map();

export function __resetPreviewVisibilityCacheForTests() {
  visibilityCache.clear();
}

async function isOpenVisibility(projectId, now) {
  const cached = visibilityCache.get(projectId);
  if (cached && cached.until > now) return cached.open;
  let open = false;
  try {
    const record = await convexQuery(makeFunctionReference('projects:getInternal'), { projectId });
    open = record?.visibility === 'public' || record?.visibility === 'unlisted';
  } catch {
    // Fail closed, and do not cache the failure.
    return false;
  }
  visibilityCache.set(projectId, { open, until: now + VISIBILITY_CACHE_MS });
  return open;
}

/**
 * Whether a preview may be served without owner proof: public or unlisted
 * projects, and anonymous projects (whose unguessable id is already the
 * capability everywhere else in the anonymous flow).
 */
export async function isOpenPreview(project, projectId, { now = Date.now() } = {}) {
  if (isAnonymousOwner(project?.userId)) return true;
  return isOpenVisibility(projectId, now);
}

/** Session cookie for this project, or an open project. */
export async function hasPreviewAccess(req, project, projectId, { now = Date.now() } = {}) {
  const cookie = readPreviewCookie(req?.headers?.cookie);
  if (cookie && verifyPreviewToken(projectId, cookie, { now, purpose: 'session' })) return true;
  return isOpenPreview(project, projectId, { now });
}

export function previewForbiddenPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Private preview</title>
<style>html,body{height:100%;margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0b0b0f;color:#e7e7ea}.wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;padding:24px}.sub{font-size:13px;color:#8f8f9a;max-width:360px}</style></head>
<body><div class="wrap"><div>This preview is private.</div><div class="sub">Open it from the project's workspace while signed in as its owner. If it still does not load, allow cookies for this site.</div></div></body></html>`;
}
