/**
 * OAuth 2.0 Authorization Server — PKCE flow for Codebase CLI.
 *
 * All data operations go through Convex.
 *
 * Endpoints:
 *   GET  /oauth/authorize    — redirect to login page with params
 *   POST /oauth/token        — exchange code for tokens / refresh
 *   POST /oauth/revoke       — revoke a refresh token
 *   GET  /oauth/userinfo     — get user info from access token
 *
 * Security:
 *   - PKCE required (S256 only, no plain)
 *   - Auth codes: 60s TTL, single use
 *   - Access tokens: JWT, 1h TTL
 *   - Refresh tokens: opaque, 30d TTL, stored in Convex, revocable
 */
import { Router } from 'express';
import { randomBytes, createHmac, createHash, timingSafeEqual } from 'crypto';
import { decode as decodeAuthJwt } from '@auth/core/jwt';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { getWalletSessionUser } from '../lib/walletSession.js';
import { createLogger } from '../lib/logger.js';
import { requireBrowserSessionCaller } from '../middleware/browserSession.js';

const router = Router();
const log = createLogger('OAuth');

const ACCESS_TOKEN_TTL = 60 * 60;           // 1 hour
const REFRESH_TOKEN_TTL = 30 * 24 * 60 * 60; // 30 days
const AUTH_CODE_TTL = 60;                    // 60 seconds
const DEVICE_CODE_TTL = 15 * 60;             // 15 minutes (RFC 8628)
const DEVICE_POLL_INTERVAL = 5;              // min seconds between polls
const DEVICE_CODE_GRANT = 'urn:ietf:params:oauth:grant-type:device_code';

// Public frontend origin used to build the device verification_uri. Mirrors
// routes/deployOauth.js: fail-closed in production, Host fallback in dev.
function frontendUrl(req) {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, '');
  if (process.env.NEXTAUTH_URL) return process.env.NEXTAUTH_URL.replace(/\/+$/, '');
  if (process.env.NODE_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_APP_URL must be set in production');
  }
  return `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
}

export function getJwtSecret() {
  const secret = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (secret) {
    return secret;
  }

  // Fail-closed by default: only return the hardcoded fallback when
  // NODE_ENV is explicitly development or test. Any other value
  // (production, staging, unset) hard-fails so we never sign JWTs
  // with a publicly-known string in any operator-facing environment.
  const env = process.env.NODE_ENV;
  if (env === 'development' || env === 'test') {
    // eslint-disable-next-line no-console
    console.warn('[OAuth] No secret env var found — using hardcoded dev secret. This is NOT safe outside dev/test.');
    return 'codebase-oauth-secret-change-me';
  }
  throw new Error(`OAuth secret missing (NODE_ENV=${env || 'unset'}). Set SESSION_SECRET, NEXTAUTH_SECRET, or AUTH_SECRET.`);
}

/**
 * Strict redirect-URI matcher for OAuth callbacks. Rejects the prefix-
 * bypass shape that the previous .startsWith() check allowed (e.g.
 * registered `https://app.example.com/cb` matching attacker-controlled
 * `https://app.example.com/cb.attacker.com/x`).
 *
 * Rules:
 *   - protocol must match exactly
 *   - hostname must match exactly
 *   - if registered URI specifies a port, candidate port must equal it
 *   - if registered URI has no port (e.g. loopback prefix for the CLI),
 *     any port on the candidate is allowed — this preserves the CLI's
 *     dynamic-port localhost callbacks
 *   - candidate path must equal registered path, or start with
 *     `registered_path + '/'`. Empty registered path allows any.
 */
function isAllowedRedirect(registered, candidate) {
  try {
    const reg = new URL(registered);
    const cand = new URL(candidate);
    if (reg.protocol !== cand.protocol) return false;
    if (reg.hostname !== cand.hostname) return false;
    if (reg.port && reg.port !== cand.port) return false;
    const regPath = reg.pathname.replace(/\/+$/, '');
    const candPath = cand.pathname.replace(/\/+$/, '');
    if (regPath === '') return true;
    if (candPath === regPath) return true;
    return candPath.startsWith(regPath + '/');
  } catch {
    return false;
  }
}

// Lazy-load Convex API
let _api = null;
let _internal = null;
async function getApi() {
  if (!_api) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _api = mod.api;
      _internal = mod.internal;
    } catch { /* not generated yet */ }
  }
  return _api;
}
async function getInternal() {
  if (!_internal) await getApi();
  return _internal;
}

// ─── JWT helpers (minimal, no dependency) ────────────────────────────

function base64url(buf) {
  return Buffer.from(buf).toString('base64url');
}

function createJWT(payload, expiresInSec) {
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64url(JSON.stringify({
    ...payload,
    iat: now,
    exp: now + expiresInSec,
  }));
  const signature = base64url(
    createHmac('sha256', getJwtSecret()).update(`${header}.${body}`).digest()
  );
  return `${header}.${body}.${signature}`;
}

/**
 * First-party access tokens (CLI, device flow) carry no audience. Tokens
 * issued to an MCP connector are bound to the MCP resource (`aud`) and are
 * only honoured by requireApiKey, which checks their grant; every other
 * bearer check — session-or-bearer routes, API key management, websockets —
 * goes through here and must refuse them.
 */
function verifyJWT(token) {
  const payload = verifySignedJWT(token);
  if (!payload || payload.aud !== undefined) return null;
  return payload;
}

/** Signature, algorithm and expiry only; callers decide on the audience. */
function verifySignedJWT(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [header, body, signature] = parts;

  // Validate the alg header — without this an attacker could submit
  // `alg: none` or substitute a different algorithm and have the
  // server-side verifier accept a forged token. We only ever sign
  // with HS256, so anything else is invalid.
  try {
    const headerJson = JSON.parse(Buffer.from(header, 'base64url').toString());
    if (headerJson.alg !== 'HS256') return null;
    if (headerJson.typ && headerJson.typ !== 'JWT') return null;
  } catch {
    return null;
  }

  const expected = base64url(
    createHmac('sha256', getJwtSecret()).update(`${header}.${body}`).digest()
  );
  // Constant-time compare so single-byte timing doesn't leak the sig.
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return null;
  try {
    if (!timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

// ─── PKCE helpers ────────────────────────────────────────────────────

function verifyCodeChallenge(codeVerifier, codeChallenge) {
  const hash = createHash('sha256').update(codeVerifier).digest();
  const computed = base64url(hash);
  return computed === codeChallenge;
}

function generateToken() {
  return randomBytes(32).toString('hex');
}

// RFC 8628 §6.1 user code: short, human-typed on a second device. Use a
// reduced alphabet that drops visually ambiguous characters (no 0/O/1/I)
// so a user reading it off a terminal can't mistype. 8 chars, grouped as
// XXXX-XXXX. Rejection-sampled from crypto bytes to keep the distribution
// uniform (no modulo bias).
const USER_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars
function generateUserCode() {
  const out = [];
  while (out.length < 8) {
    for (const byte of randomBytes(16)) {
      if (byte < 256 - (256 % USER_CODE_ALPHABET.length)) {
        out.push(USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length]);
        if (out.length === 8) break;
      }
    }
  }
  return `${out.slice(0, 4).join('')}-${out.slice(4).join('')}`;
}

// Normalize a user-entered code: uppercase, strip everything outside the
// alphabet (spaces, dashes), then re-insert the canonical dash.
function normalizeUserCode(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .split('')
    .filter((c) => USER_CODE_ALPHABET.includes(c))
    .join('');
  if (cleaned.length !== 8) return null;
  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
}

// ─── NextAuth session cookie verification ─────────────────────────────
// Decode the JWE session token NextAuth (Auth.js v5) sets on sign-in.
// Returns the externalId (email/sub) the session was issued for, or
// null if the cookie is absent / invalid / expired. We rely on the
// shared NEXTAUTH_SECRET that the Next.js frontend uses, so any
// session minted by the frontend is verifiable here without an extra
// network call.
//
// The frontend's NextAuth config overrides the v5 default cookie name
// to keep the legacy v4-style `next-auth.session-token` so that
// existing sessions survive upgrades (see web/lib/auth.ts). The cookie
// name doubles as the JWE encryption "salt" in v5, so the same name
// must be passed to decode().
const SESSION_COOKIE_SECURE = '__Secure-next-auth.session-token';
const SESSION_COOKIE_PLAIN = 'next-auth.session-token';

function parseCookieHeader(header) {
  if (!header || typeof header !== 'string') return {};
  const out = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
  }
  return out;
}

export async function getSessionExternalId(req) {
  const cookies = parseCookieHeader(req.headers.cookie);
  let cookieName = null;
  let token = null;
  if (cookies[SESSION_COOKIE_SECURE]) {
    cookieName = SESSION_COOKIE_SECURE;
    token = cookies[SESSION_COOKIE_SECURE];
  } else if (cookies[SESSION_COOKIE_PLAIN]) {
    cookieName = SESSION_COOKIE_PLAIN;
    token = cookies[SESSION_COOKIE_PLAIN];
  }

  if (token) {
    const secret = process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
    if (!secret) {
      log.warn('NEXTAUTH_SECRET not set on backend; cannot verify session cookie');
    } else {
      try {
        const session = await decodeAuthJwt({ token, salt: cookieName, secret });
        if (session) return session.email || session.sub || null;
      } catch (err) {
        log.warn('Session cookie decode failed', { error: err?.message });
      }
    }
  }

  // Wallet (SIWE) session — first-class alongside NextAuth. Wallet-authed
  // users (e.g. the Base builder) hold our own HMAC-signed codebase-session
  // cookie instead of a NextAuth JWT; recognizing it here lets them own and
  // open projects through the same requireAuthOrSession gate as everyone else.
  const walletUser = getWalletSessionUser(req);
  return walletUser?.userId || null;
}

// ─── Middleware: extract & verify access token ───────────────────────

export function requireAuth(req, res, next) {
  // Accept both Authorization: Bearer and x-api-key (Anthropic Messages protocol)
  const authHeader = req.headers.authorization || '';
  const xApiKey = req.headers['x-api-key'] || '';

  let token;
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  } else if (xApiKey) {
    token = xApiKey;
  } else {
    return res.status(401).json({ error: 'missing_token', error_description: 'Bearer token or x-api-key required' });
  }
  const payload = verifyJWT(token);
  if (!payload) {
    return res.status(401).json({ error: 'invalid_token', error_description: 'Token expired or invalid' });
  }

  req.auth = payload; // { sub, scopes, client_id }
  next();
}

/**
 * Scope enforcement (launch T0.8). requireAuth verified the token and set
 * req.auth.scopes but nothing ever read them — an inference-only token could
 * open Checkout, the Billing Portal, or deploy. Mount after requireAuth /
 * requireAuthOrSession. Session-cookie callers carry the full default scope
 * set, so browser flows are unaffected; `admin:*` satisfies everything.
 */
export function requireScope(...needed) {
  return function scopeGuard(req, res, next) {
    const scopes = Array.isArray(req.auth?.scopes) ? req.auth.scopes : [];
    if (scopes.includes('admin:*')) return next();
    const missing = needed.filter((scope) => !scopes.includes(scope));
    if (missing.length > 0) {
      return res.status(403).json({
        error: 'insufficient_scope',
        error_description: `This token lacks the required scope: ${missing.join(', ')}`,
        required: needed,
      });
    }
    return next();
  };
}

// A signed-in browser session is the owner at the keyboard, so it may
// publish. Bearer tokens (CLI, MCP, agents) publish only when they were
// explicitly granted deploys:write / gallery:write.
export const SESSION_SCOPES = Object.freeze(['inference', 'projects', 'credits', 'deploys:write', 'gallery:write']);

// Like requireAuth but also accepts a verified NextAuth session cookie.
// Use on routes called from both the browser (cookie) and the CLI (Bearer).
// On success populates `req.auth = { sub, scopes, client_id }`.
export async function requireAuthOrSession(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const xApiKey = req.headers['x-api-key'] || '';
  if (authHeader.startsWith('Bearer ') || xApiKey) {
    return requireAuth(req, res, next);
  }
  const externalId = await getSessionExternalId(req);
  if (!externalId) {
    return res.status(401).json({ error: 'missing_auth', error_description: 'Bearer token or session cookie required' });
  }
  req.auth = { sub: externalId, scopes: [...SESSION_SCOPES], client_id: 'session' };
  next();
}

// 404 on ownership mismatch (not 403) so we don't leak which projectIds
// exist. Loads the project once and stashes it on req for downstream
// handlers to reuse — avoid double-lookups.
export function ownsProject() {
  return async function ownsProjectMw(req, res, next) {
    // Some project routes name the param :id (e.g. /projects/:id/secrets),
    // others :projectId. Accept both so ownership actually runs instead of
    // 400-ing the route into a dead end (F-D).
    const projectId = req.params.projectId || req.params.id;
    if (!projectId) return res.status(400).json({ error: 'projectId required' });
    try {
      const { projectService } = await import('../services/projectService.js');
      const project = await projectService.getProject(projectId);
      if (!project) return res.status(404).json({ error: 'project not found' });
      // Fail closed: a project with a falsy userId is unowned — nobody can
      // prove ownership, so deny rather than letting any authenticated caller
      // through (the previous `project.userId && …` truthiness check granted
      // access to every ownerless project).
      if (!project.userId || project.userId !== req.auth?.sub) {
        return res.status(404).json({ error: 'project not found' });
      }
      req.project = project;
      next();
    } catch (err) {
      log.error('ownsProject lookup failed', { projectId, error: err.message });
      return res.status(500).json({ error: 'server_error' });
    }
  };
}

// ─── POST /oauth/authorize — generate auth code ─────────────────────

router.post('/oauth/authorize', async (req, res) => {
  try {
    const {
      client_id, redirect_uri, code_challenge, code_challenge_method,
      scope, state, user_id,
    } = req.body || {};

    // Validate required fields
    if (!client_id || !redirect_uri || !code_challenge || !scope || !state || !user_id) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Missing required parameters' });
    }

    if (typeof scope !== 'string') {
      return res.status(400).json({ error: 'invalid_scope', error_description: 'scope must be a space-separated string' });
    }

    if (code_challenge_method !== 'S256') {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Only S256 code_challenge_method is supported' });
    }

    const requestedScopes = scope.split(' ').filter(Boolean);

    const api = await getApi();
    if (!api) {
      return res.status(503).json({ error: 'server_error', error_description: 'OAuth service unavailable' });
    }

    const client = await convexQuery((await getInternal()).oauth.getClient, { clientId: client_id });
    if (!client || client.dynamic) { // connectors use routes/mcpOauth.js only
      return res.status(400).json({ error: 'invalid_client', error_description: 'Unknown client_id' });
    }

    // Validate redirect_uri
    const validRedirect = client.redirectUris.some(uri => isAllowedRedirect(uri, redirect_uri));
    if (!validRedirect) {
      return res.status(400).json({ error: 'invalid_redirect_uri', error_description: 'Redirect URI not registered' });
    }

    // Validate scopes
    const invalidScopes = requestedScopes.filter(s => !client.scopes.includes(s));
    if (invalidScopes.length > 0) {
      return res.status(400).json({ error: 'invalid_scope', error_description: `Invalid scopes: ${invalidScopes.join(', ')}` });
    }

    // Verify the caller actually has an authenticated session — derive
    // the canonical user_id from the NextAuth session cookie, not from
    // the request body. The body's user_id is treated as advisory only
    // and must match the session if both are present.
    //
    // Why: a version that trusted body.user_id with no auth let anyone
    // POST a real user's id, mint a code, exchange it, and receive a
    // valid access JWT for that account — full takeover via user_id
    // enumeration. Development keeps the cookie-less shortcut so
    // curl-driven flows against a local stack still work; production
    // refuses outright (LH-08).
    const sessionUser = await getSessionExternalId(req);
    let effectiveUserId;
    if (sessionUser) {
      if (user_id && user_id !== sessionUser) {
        log.warn('Authorize body user_id does not match session', { sessionUser, bodyUser: user_id });
        return res.status(403).json({ error: 'user_mismatch', error_description: 'Body user_id does not match authenticated session' });
      }
      effectiveUserId = sessionUser;
    } else if (process.env.NODE_ENV === 'development') {
      log.warn('DEV ONLY: authorize without session cookie — trusting body user_id', { client_id, user_id });
      effectiveUserId = user_id;
    } else {
      log.warn('Authorize refused: no verified session cookie', { client_id, user_id });
      return res.status(401).json({ error: 'access_denied', error_description: 'Authenticated session required' });
    }

    const internal = await getInternal();
    const userRow = await convexQuery(internal.users.getByExternalIdInternal, { externalId: effectiveUserId });
    if (!userRow) {
      log.warn('Authorize attempted with unknown user_id', { client_id, user_id: effectiveUserId });
      return res.status(400).json({ error: 'invalid_request', error_description: 'Unknown user' });
    }

    // Generate auth code via Convex (internalMutation — admin-key only)
    const code = generateToken();
    await convexMutation(internal.oauth.createCode, {
      code, clientId: client_id, userId: effectiveUserId,
      codeChallenge: code_challenge, redirectUri: redirect_uri,
      scopes: requestedScopes,
    });

    log.info('Auth code issued', { client_id, user_id: effectiveUserId, sessionVerified: !!sessionUser, scopes: requestedScopes });
    return res.json({ code, state, redirect_uri });
  } catch (err) {
    log.error('Authorize error', { error: err.message });
    res.status(500).json({ error: 'server_error', error_description: err.message });
  }
});

// ─── POST /oauth/token — exchange code or refresh ────────────────────

router.post('/oauth/token', rateLimit({ family: 'oauth.token' }), async (req, res) => {
  try {
    const { grant_type, client_id, code, code_verifier, redirect_uri, state, refresh_token } = req.body || {};

    if (!grant_type || !client_id) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'grant_type and client_id required' });
    }

    const api = await getApi();
    if (!api) {
      return res.status(503).json({ error: 'server_error', error_description: 'OAuth service unavailable' });
    }

    // Validate client exists
    const client = await convexQuery((await getInternal()).oauth.getClient, { clientId: client_id });
    if (!client || client.dynamic) { // connectors use routes/mcpOauth.js only
      return res.status(400).json({ error: 'invalid_client' });
    }

    if (grant_type === 'authorization_code') {
      if (!code || !code_verifier || !redirect_uri) {
        return res.status(400).json({ error: 'invalid_request', error_description: 'code, code_verifier, and redirect_uri required' });
      }

      const internalC = await getInternal();
      const consumed = await convexMutation(internalC.oauth.consumeCode, { code, clientId: client_id });
      if (!consumed) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid, expired, or already used authorization code' });
      }

      const authCode = {
        user_id: consumed.userId,
        code_challenge: consumed.codeChallenge,
        redirect_uri: consumed.redirectUri,
        scopes: consumed.scopes,
      };

      // Verify PKCE
      if (!verifyCodeChallenge(code_verifier, authCode.code_challenge)) {
        log.warn('PKCE verification failed', { client_id, user_id: authCode.user_id });
        return res.status(400).json({ error: 'invalid_grant', error_description: 'PKCE verification failed' });
      }

      // Verify redirect_uri matches
      if (redirect_uri !== authCode.redirect_uri) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
      }

      // Generate tokens
      const accessToken = createJWT({
        sub: authCode.user_id,
        client_id,
        scopes: authCode.scopes,
      }, ACCESS_TOKEN_TTL);

      const newRefreshToken = generateToken();

      // Store refresh token (internalMutation — admin-key only)
      const internalA = await getInternal();
      await convexMutation(internalA.oauth.createToken, {
        userId: authCode.user_id, clientId: client_id,
        refreshToken: newRefreshToken, scopes: authCode.scopes,
      });

      log.info('Token issued', { client_id, user_id: authCode.user_id, grant: 'authorization_code' });

      return res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL,
        refresh_token: newRefreshToken,
        scope: authCode.scopes.join(' '),
      });

    } else if (grant_type === 'refresh_token') {
      if (!refresh_token) {
        return res.status(400).json({ error: 'invalid_request', error_description: 'refresh_token required' });
      }

      const internalR = await getInternal();
      const consumed = await convexMutation(internalR.oauth.consumeRefreshToken, { refreshToken: refresh_token, clientId: client_id });
      if (!consumed) {
        return res.status(400).json({ error: 'invalid_grant', error_description: 'Invalid or expired refresh token' });
      }

      const storedToken = {
        user_id: consumed.userId,
        scopes: consumed.scopes,
      };

      // Rotate refresh token (internalMutation — admin-key only)
      const newRefreshToken = generateToken();
      const internalB = await getInternal();
      await convexMutation(internalB.oauth.createToken, {
        userId: storedToken.user_id, clientId: client_id,
        refreshToken: newRefreshToken, scopes: storedToken.scopes,
      });

      // Issue new access token
      const accessToken = createJWT({
        sub: storedToken.user_id,
        client_id,
        scopes: storedToken.scopes,
      }, ACCESS_TOKEN_TTL);

      log.info('Token refreshed', { client_id, user_id: storedToken.user_id });

      return res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL,
        refresh_token: newRefreshToken,
        scope: storedToken.scopes.join(' '),
      });

    } else if (grant_type === DEVICE_CODE_GRANT) {
      // RFC 8628 §3.4 — device polls here until the user approves. We
      // return the spec's OAuth error codes (HTTP 400) so a compliant
      // client distinguishes "keep waiting" from "give up".
      const device_code = req.body?.device_code;
      if (!device_code) {
        return res.status(400).json({ error: 'invalid_request', error_description: 'device_code required' });
      }

      const internalD = await getInternal();
      const result = await convexMutation(internalD.oauth.pollDeviceCode, {
        deviceCode: device_code, clientId: client_id,
      });

      switch (result.status) {
        case 'pending':
          return res.status(400).json({ error: 'authorization_pending' });
        case 'slow_down':
          return res.status(400).json({ error: 'slow_down' });
        case 'denied':
          return res.status(400).json({ error: 'access_denied' });
        case 'expired':
          return res.status(400).json({ error: 'expired_token' });
        case 'invalid':
          return res.status(400).json({ error: 'invalid_grant', error_description: 'Unknown or mismatched device_code' });
        case 'approved':
          break;
        default:
          return res.status(400).json({ error: 'invalid_grant' });
      }

      const accessToken = createJWT({
        sub: result.userId,
        client_id,
        scopes: result.scopes,
      }, ACCESS_TOKEN_TTL);

      const newRefreshToken = generateToken();
      const internalE = await getInternal();
      await convexMutation(internalE.oauth.createToken, {
        userId: result.userId, clientId: client_id,
        refreshToken: newRefreshToken, scopes: result.scopes,
      });

      log.info('Token issued', { client_id, user_id: result.userId, grant: 'device_code' });

      return res.json({
        access_token: accessToken,
        token_type: 'Bearer',
        expires_in: ACCESS_TOKEN_TTL,
        refresh_token: newRefreshToken,
        scope: result.scopes.join(' '),
      });

    } else {
      return res.status(400).json({ error: 'unsupported_grant_type' });
    }
  } catch (err) {
    log.error('Token error', { error: err.message });
    res.status(500).json({ error: 'server_error', error_description: err.message });
  }
});

// ─── POST /oauth/device/code — start a device authorization (RFC 8628) ─
// Public clients call this with no user context; the user approves the
// returned user_code on a second device.
router.post('/oauth/device/code', rateLimit({ family: 'oauth.token' }), async (req, res) => {
  try {
    const { client_id, scope } = req.body || {};
    if (!client_id) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'client_id required' });
    }
    if (scope !== undefined && scope !== null && typeof scope !== 'string') {
      return res.status(400).json({ error: 'invalid_scope', error_description: 'scope must be a space-separated string' });
    }

    const api = await getApi();
    if (!api) {
      return res.status(503).json({ error: 'server_error', error_description: 'OAuth service unavailable' });
    }

    const client = await convexQuery((await getInternal()).oauth.getClient, { clientId: client_id });
    if (!client || client.dynamic) { // connectors use routes/mcpOauth.js only
      return res.status(400).json({ error: 'invalid_client', error_description: 'Unknown client_id' });
    }

    // Default to the client's full granted scope set when none requested.
    const requestedScopes = scope ? scope.split(' ').filter(Boolean) : client.scopes;
    const invalidScopes = requestedScopes.filter((s) => !client.scopes.includes(s));
    if (invalidScopes.length > 0) {
      return res.status(400).json({ error: 'invalid_scope', error_description: `Invalid scopes: ${invalidScopes.join(', ')}` });
    }

    const deviceCode = generateToken();
    const userCode = generateUserCode();
    const internal = await getInternal();
    await convexMutation(internal.oauth.createDeviceCode, {
      deviceCode, userCode, clientId: client_id,
      scopes: requestedScopes,
      expiresInSec: DEVICE_CODE_TTL, interval: DEVICE_POLL_INTERVAL,
    });

    const base = frontendUrl(req);
    const verificationUri = `${base}/activate`;
    log.info('Device code issued', { client_id, scopes: requestedScopes });

    return res.json({
      device_code: deviceCode,
      user_code: userCode,
      verification_uri: verificationUri,
      verification_uri_complete: `${verificationUri}?user_code=${encodeURIComponent(userCode)}`,
      expires_in: DEVICE_CODE_TTL,
      interval: DEVICE_POLL_INTERVAL,
    });
  } catch (err) {
    log.error('Device code error', { error: err.message });
    res.status(500).json({ error: 'server_error', error_description: err.message });
  }
});

// ─── GET /oauth/device — display info for the approval page ──────────
// No auth: returns only the client name and requested scopes so the
// /activate page can render what the user is about to grant. The
// device_code secret is never exposed by user_code lookup.
router.get('/oauth/device', async (req, res) => {
  const userCode = normalizeUserCode(req.query?.user_code);
  if (!userCode) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'Malformed user_code' });
  }
  const api = await getApi();
  if (!api) {
    return res.status(503).json({ error: 'server_error', error_description: 'OAuth service unavailable' });
  }
  const row = await convexQuery((await getInternal()).oauth.getDeviceByUserCode, { userCode });
  if (!row) {
    return res.status(404).json({ error: 'not_found', error_description: 'Unknown code' });
  }
  const client = await convexQuery((await getInternal()).oauth.getClient, { clientId: row.clientId });
  return res.json({
    user_code: userCode,
    client_id: row.clientId,
    client_name: client?.name || row.clientId,
    scopes: row.scopes,
    status: row.status,
    expired: row.expired,
  });
});

// ─── POST /oauth/device/decision — approve or deny (requires session) ─
// Called by the /activate page. The approving user is taken from the
// verified NextAuth session cookie, never from the body, so a logged-in
// user can only ever bind a device to their own account.
router.post('/oauth/device/decision', requireAuthOrSession, requireBrowserSessionCaller, async (req, res) => {
  const userCode = normalizeUserCode(req.body?.user_code);
  const approve = req.body?.approve === true;
  if (!userCode) {
    return res.status(400).json({ error: 'invalid_request', error_description: 'Malformed user_code' });
  }

  const externalId = req.auth?.sub;
  if (!externalId) {
    return res.status(401).json({ error: 'missing_auth' });
  }

  const internal = await getInternal();
  const result = await convexMutation(internal.oauth.decideDeviceCode, {
    userCode, userId: externalId, approve,
  });

  if (!result.ok) {
    const code = result.reason === 'not_found' ? 404 : 400;
    return res.status(code).json({ error: result.reason });
  }

  log.info('Device decision recorded', { client_id: result.clientId, approve, user_id: externalId });
  return res.json({ ok: true, approved: approve });
});

// ─── POST /oauth/revoke — revoke refresh token ──────────────────────

router.post(
  '/oauth/revoke',
  rateLimit({ family: 'oauth.revoke' }),
  (req, res, next) => {
    const { token, client_id } = req.body || {};
    if (!token || !client_id) {
      return res.status(400).json({ error: 'invalid_request' });
    }
    next();
  },
  requireAuthOrSession,
  async (req, res) => {
    const { token, client_id } = req.body || {};
    const internal = await getInternal();
    if (!internal) {
      return res.status(503).json({ error: 'server_error', error_description: 'No backend available for token revocation' });
    }

    const tokenMeta = await convexQuery(internal.oauth.getRefreshTokenMetadata, { refreshToken: token });
    if (!tokenMeta) {
      return res.json({ ok: true });
    }

    const authClientId = req.auth?.client_id || 'session';
    const authSubject = req.auth?.sub || null;
    const sameClient = tokenMeta.clientId === client_id && (authClientId === 'session' || authClientId === client_id);
    const sameUser = authSubject && tokenMeta.userId === authSubject;
    const stillRevocable = !tokenMeta.revoked && tokenMeta.expiresAt >= Date.now();

    if (!sameClient || !sameUser || !stillRevocable) {
      log.warn('OAuth revoke ignored for non-owner or inactive token', {
        client_id,
        auth_client_id: authClientId,
        auth_subject: authSubject,
        token_client_id: tokenMeta.clientId,
        token_user_id: tokenMeta.userId,
        token_revoked: tokenMeta.revoked,
        token_expired: tokenMeta.expiresAt < Date.now(),
      });
      return res.json({ ok: true });
    }

    await convexMutation(internal.oauth.revokeToken, { refreshToken: token });
    return res.json({ ok: true });
  },
);

// ─── GET /oauth/userinfo — get user from access token ────────────────

router.get('/oauth/userinfo', requireAuth, async (req, res) => {
  const { sub: userId, scopes } = req.auth;

  const api = await getApi();
  const internal = await getInternal();
  if (api && internal) {
    const user = await convexQuery(internal.users.getByExternalIdInternal, { externalId: userId });
    if (user) {
      return res.json({
        id: userId,
        email: user.email || null,
        name: user.name || null,
        wallet_address: user.walletAddress || null,
        scopes,
      });
    }
  }

  // Convex unavailable — return minimal info from JWT
  res.json({ id: userId, scopes });
});

// Note: OAuth cleanup (expired codes, revoked tokens) is handled by convex/crons.ts

export default router;
export { createJWT, verifyJWT, verifySignedJWT };
