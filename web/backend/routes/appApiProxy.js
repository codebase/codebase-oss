/**
 * /app-api/* — forwards generated-app API traffic to the TrailBase
 * orchestrator. Mirrors the production Nginx rule
 * (codebase.design/app-api/* → 10.0.0.204:9000/proxy/*) so that
 * preview iframes and dev requests resolve identically to deploy.
 *
 * Generated frontend code uses relative paths like
 *   fetch('/app-api/<appId>/api/records/v1/todos')
 * thanks to backend_provision / backend_create_table tool output. This
 * route is what makes those relative paths work outside production.
 *
 * Why this matters: previously the backend_* tools handed the model the
 * absolute https://codebase.design/... URL, which the model embedded
 * verbatim. That URL is CORS-blocked from preview iframes and tied
 * builds to one deployment domain. Switching tools to relative paths
 * required a same-origin proxy in dev; this is it.
 */

import express from 'express';
import http from 'http';
import { verifyAppApiToken } from '../lib/appApiToken.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { verifyJWT } from './oauth.js';

const router = express.Router();

// Platform cookies (sign-in sessions, the anonymous identity, preview access,
// QA token) belong to Codebase, never to a generated app's backend.
const PLATFORM_COOKIE = /^(?:(?:__Secure-|__Host-)?(?:next-auth|authjs)\.|__Host-codebase_|codebase-|cb_)/;

function stripPlatformCookies(header) {
  if (!header) return undefined;
  const kept = String(header).split(';')
    .map((part) => part.trim())
    .filter((part) => part && !PLATFORM_COOKIE.test(part.split('=')[0].trim()));
  return kept.length ? kept.join('; ') : undefined;
}

// A Codebase API key or first-party JWT must not reach the app; the app's own
// TrailBase auth token (also a Bearer) passes through.
function isPlatformAuthorization(value) {
  const token = String(value || '').replace(/^Bearer\s+/i, '').trim();
  return token.startsWith('cb_') || verifyJWT(token) !== null;
}

/** The request tail with no `.`/`..` segment in any encoding, or null. */
function safeTail(tail) {
  const pathOnly = tail.split('?')[0];
  if (pathOnly.includes('\\')) return null;
  let decoded;
  try { decoded = decodeURIComponent(pathOnly); } catch { return null; }
  if (decoded.includes('\\')) return null;
  const segments = decoded.split('/');
  if (segments.some((segment) => segment === '.' || segment === '..')) return null;
  return tail;
}

const TRAILBASE_HOST = process.env.TRAILBASE_HOST || '10.0.0.204';
const TRAILBASE_CONTROL_PORT = parseInt(process.env.TRAILBASE_CONTROL_PORT || '9000', 10);

router.all('/app-api/:appId/*', rateLimit({ family: 'app-api' }), (req, res) => {
  const { appId } = req.params;

  // Capability check: the appId is public (it's in every preview URL), so the
  // request must also carry the per-app token. The preview's injected fetch
  // shim attaches it automatically (X-App-Token); without it, knowing an appId
  // is not enough to read or write that app's database.
  const token = req.get('x-app-token') || (typeof req.query.__t === 'string' ? req.query.__t : '');
  if (!verifyAppApiToken(appId, token)) {
    return res.status(403).json({ error: 'app-api: missing or invalid app token' });
  }

  // Reconstruct everything after /app-api/<appId>/ — req.params[0] is
  // the wildcard tail; req.url retains query string.
  const tailMatch = (req.originalUrl || req.url).match(/^\/app-api\/[^/]+(\/.*)?$/);
  const tail = safeTail((tailMatch && tailMatch[1]) || '/');
  // The orchestrator normalises paths, so a dot segment would leave this
  // app's /proxy/<appId>/ prefix for another app or its control API.
  if (tail === null) return res.status(400).json({ error: 'app-api: invalid path' });
  const proxyPath = `/proxy/${appId}${tail}`;

  const headers = { ...req.headers, host: `${TRAILBASE_HOST}:${TRAILBASE_CONTROL_PORT}` };
  delete headers['x-app-token'];
  delete headers['x-api-key'];
  const cookie = stripPlatformCookies(headers.cookie);
  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;
  if (headers.authorization && isPlatformAuthorization(headers.authorization)) delete headers.authorization;

  const proxyReq = http.request(
    {
      hostname: TRAILBASE_HOST,
      port: TRAILBASE_CONTROL_PORT,
      path: proxyPath,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', (err) => {
    if (!res.headersSent) res.status(502).json({ error: 'app-api proxy error', detail: err.message });
  });
  proxyReq.setTimeout(30_000, () => {
    proxyReq.destroy();
    if (!res.headersSent) res.status(504).json({ error: 'app-api proxy timeout' });
  });
  req.pipe(proxyReq);
});

export default router;
