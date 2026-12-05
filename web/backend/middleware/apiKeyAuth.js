/**
 * API Key Authentication Middleware (Q-79)
 *
 * Validates X-API-Key header against the Convex apiKeys table.
 * Keys are stored as SHA-256 hashes — plaintext is never persisted.
 *
 * Falls back to a static GATEWAY_API_KEY env var when Convex is unavailable
 * (local dev / bootstrap). In that mode all scopes are granted.
 */
import { createHash } from 'crypto';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { verifySignedJWT } from '../routes/oauth.js';
import { isConnectorApiPath, isMcpResource } from '../lib/mcpOauth.js';
import { safeEqual } from '../lib/safeCompare.js';

const log = createLogger('ApiKeyAuth');

/** SHA-256 hash a raw API key. */
export function hashKey(raw) {
  return createHash('sha256').update(raw).digest('hex');
}

async function loadInternal() {
  try {
    return (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal;
  } catch {
    return null;
  }
}

/**
 * Who a verified OAuth access token speaks for.
 *
 * First-party tokens (no audience) keep their own scopes and carry no budget.
 * A connector token must be bound to the hosted MCP resource and name its
 * grant. The grant row is read on every request so a revoke takes effect at
 * once, its scopes cap the token's, and it becomes req.apiKey so the per-key
 * spending limit applies to builds the connector starts.
 */
async function oauthIdentity(payload) {
  if (payload.aud === undefined) {
    return {
      userId: payload.sub,
      apiKey: { scopes: payload.scopes || [], environment: 'live', authType: 'oauth', clientId: payload.client_id },
    };
  }
  const refused = { status: 401, error: 'invalid_token', description: 'Token is not valid for this resource' };
  if (!isMcpResource(payload.aud) || typeof payload.gid !== 'string' || !payload.gid) return refused;

  const unavailable = { status: 503, error: 'server_error', description: 'Token validation unavailable' };
  const internal = await loadInternal();
  if (!internal?.apiKeys?.getByPrefix) return unavailable;
  let grant;
  try {
    grant = await convexQuery(internal.apiKeys.getByPrefix, { prefix: payload.gid });
  } catch (err) {
    log.error('Connector grant lookup failed', { error: err.message });
    return unavailable;
  }
  if (!grant || grant.revokedAt || !grant.oauthClientId
    || grant.userId !== payload.sub || grant.oauthClientId !== payload.client_id) {
    return { ...refused, description: 'This connection was revoked or no longer exists' };
  }

  const held = new Set(grant.scopes || []);
  const scopes = (Array.isArray(payload.scopes) ? payload.scopes : []).filter((scope) => held.has(scope));
  if (internal.apiKeys.touch && grant.keyHash) {
    convexMutation(internal.apiKeys.touch, { keyHash: grant.keyHash }).catch(() => {});
  }
  return {
    userId: grant.userId,
    apiKey: { ...grant, scopes, authType: 'oauth', clientId: grant.oauthClientId },
  };
}

/**
 * Express middleware — rejects requests without a valid API key.
 *
 * Populates req.apiKey (the Convex record) and req.userId on success.
 *
 * @param {{ scopes?: string[] }} opts  Optional required scopes
 */
export function requireApiKey(opts = {}) {
  const requiredScopes = opts.scopes || [];
  const anyScopes = opts.anyScopes || [];

  // Authorized if the token holds admin:*, AND every `scopes` entry, AND (when
  // `anyScopes` is set) at least one of them. anyScopes lets an endpoint accept
  // either scope vocabulary — e.g. the OAuth 'credits' scope OR the api-key
  // 'billing:read' scope — so both CLI (OAuth) and API-key callers pass.
  const authorized = (granted) => {
    const set = new Set(granted || []);
    if (set.has('admin:*')) return true;
    if (requiredScopes.length && !requiredScopes.every((s) => set.has(s))) return false;
    if (anyScopes.length && !anyScopes.some((s) => set.has(s))) return false;
    return true;
  };
  const scopeError = [
    requiredScopes.length ? requiredScopes.join(', ') : null,
    anyScopes.length ? `one of: ${anyScopes.join(', ')}` : null,
  ].filter(Boolean).join('; ');

  return async (req, res, next) => {
    const raw = req.headers['x-api-key'];

    // OAuth access tokens are signed JWTs; issued Codebase API keys are
    // opaque. Anthropic-compatible clients (and the hosted MCP loopback) send
    // the token in X-API-Key, others as a Bearer. A JWT in X-API-Key that does
    // not verify falls through to the hashed API-key lookup; a Bearer that
    // does not verify is refused.
    const authHeader = req.headers.authorization || '';
    const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const token = raw && typeof raw === 'string' ? raw : (!raw && bearer ? bearer : '');
    const payload = token ? verifySignedJWT(token) : null;
    if (!payload && !raw && bearer) {
      return res.status(401).json({ error: 'invalid_token', error_description: 'Token expired or invalid' });
    }
    if (payload) {
      if (payload.aud !== undefined && !isConnectorApiPath(req.originalUrl || req.url)) {
        return res.status(403).json({ error: 'This route is not available to connected apps' });
      }
      const identity = await oauthIdentity(payload);
      if (identity.status) {
        return res.status(identity.status).json({ error: identity.error, error_description: identity.description });
      }
      if (!authorized(identity.apiKey.scopes)) {
        return res.status(403).json({ error: `Missing required scope: ${scopeError}` });
      }
      req.apiKey = identity.apiKey;
      req.userId = identity.userId;
      return next();
    }

    if (!raw) {
      return res.status(401).json({ error: 'API key required. Pass X-API-Key header.' });
    }

    // Fast path: static env key (local dev / bootstrap)
    const staticKey = process.env.GATEWAY_API_KEY;
    if (staticKey && safeEqual(raw, staticKey)) {
      req.apiKey = { scopes: ['admin:*'], environment: 'live' };
      req.userId = 'admin';
      return next();
    }

    // Convex-backed key lookup
    try {
      const keyHash = hashKey(raw);
      let internal;
      try { internal = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { internal = null; }

      if (!internal?.apiKeys?.getByHash) {
        // Convex not available and no static key matched
        return res.status(503).json({ error: 'API key validation unavailable' });
      }

      const record = await convexQuery(internal.apiKeys.getByHash, { keyHash });
      if (!record || record.revokedAt) {
        return res.status(401).json({ error: 'Invalid or revoked API key' });
      }
      if (record.expiresAt && record.expiresAt < Date.now()) {
        return res.status(401).json({ error: 'API key expired' });
      }

      // Scope check (required-all + optional any-of)
      if (!authorized(record.scopes)) {
        return res.status(403).json({ error: `Missing required scope: ${scopeError}` });
      }

      req.apiKey = record;
      req.userId = record.userId;

      // Touch lastUsedAt (debounced, fire-and-forget)
      if (internal.apiKeys.touch) {
        convexMutation(internal.apiKeys.touch, { keyHash }).catch(() => {});
      }
      next();
    } catch (err) {
      log.error('API key validation failed', { error: err.message });
      return res.status(500).json({ error: 'API key validation failed' });
    }
  };
}

/**
 * Authenticate either an OAuth access token or an issued Codebase API key,
 * then expose the OAuth-shaped req.auth contract used by inference routes.
 */
export function requirePlatformAuth(opts = {}) {
  const authenticate = requireApiKey(opts);
  return (req, res, next) => authenticate(req, res, () => {
    const apiKey = req.apiKey || {};
    req.auth = {
      sub: req.userId,
      scopes: apiKey.scopes || [],
      client_id: apiKey.clientId || (apiKey.authType === 'oauth' ? 'oauth' : 'api-key'),
    };
    next();
  });
}

/**
 * Optional API key — if present, validate it; if absent, continue as anon.
 * Useful for endpoints that work both authenticated and unauthenticated.
 */
export function optionalApiKey() {
  return async (req, res, next) => {
    if (!req.headers['x-api-key']) return next();
    return requireApiKey()(req, res, next);
  };
}
