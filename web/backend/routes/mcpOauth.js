/**
 * OAuth 2.1 for MCP connectors (claude.ai, ChatGPT) — the MCP 2025-06-18
 * authorization profile on top of the first-party OAuth in routes/oauth.js.
 *
 *   POST /api/oauth/register  RFC 7591 dynamic registration (public clients)
 *   GET  /api/oauth/connect   validate an authorization request for the
 *                             consent page at /oauth/authorize (Next.js)
 *   POST /api/oauth/connect   the signed-in owner's Approve / Deny
 *   POST /api/oauth/token     code and refresh grants for connector clients;
 *                             first-party clients fall through to oauth.js
 *
 * The edge strips /api from these, so each is registered in both forms.
 * Discovery documents (RFC 9728, RFC 8414) are served by Next.js at
 * /.well-known/*, since the frontends answer the site root.
 *
 * What a connector gets: the agent scopes only (lib/mcpOauth.js), PKCE S256,
 * 60-second single-use codes bound to client, redirect_uri, challenge and
 * resource, and 1-hour access tokens whose audience is the MCP endpoint.
 * The first code exchange creates a grant — an apiKeys row with
 * oauthClientId — carrying the spending limit chosen on the consent screen;
 * approving the same client again reuses that grant with the new limit.
 * Tokens name that grant, so /api/v1 bills and caps builds exactly like a
 * key, and revoking it in Settings cuts off access and refresh at once.
 */
import express, { Router } from 'express';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { hashKey } from '../middleware/apiKeyAuth.js';
import { parseBudgetCredits } from '../lib/apiKeyBudget.js';
import {
  GRANT_PREFIX_TAG, MCP_AGENT_SCOPES, isMcpResource, mcpResource, publicOrigin,
} from '../lib/mcpOauth.js';
import { createJWT, getJwtSecret, getSessionExternalId } from './oauth.js';

const log = createLogger('McpOAuth');
const router = Router();

const ACCESS_TOKEN_TTL = 60 * 60;
const CONSENT_TTL_MS = 10 * 60 * 1000;
const MAX_REDIRECT_URIS = 10;
const MAX_URI_LENGTH = 2048;
const MAX_CLIENT_NAME = 80;
const GRANT_PREFIX_LEN = 16; // API_KEY_PREFIX_LEN: the settings UI shows the same width.
const PKCE_VALUE = /^[A-Za-z0-9\-._~]{43,128}$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// What each scope lets a connector do, in the owner's words, for the consent page.
const SCOPE_WORDING = {
  'projects:read': 'See your projects and their files',
  'builds:read': 'See your builds, their status and private previews',
  'builds:write': 'Start and change builds on your account, spending your credits',
};

const formParser = express.urlencoded({ extended: false, limit: '16kb' });

const paths = (path) => [`/api${path}`, path];

function oauthError(res, status, error, description) {
  res.set('Cache-Control', 'no-store');
  return res.status(status).json({ error, error_description: description });
}

async function getInternal() {
  try {
    return (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal ?? null;
  } catch {
    return null;
  }
}

async function getConnectorClient(internal, clientId) {
  if (typeof clientId !== 'string' || !clientId) return null;
  const client = await convexQuery(internal.oauth.getClient, { clientId });
  return client?.dynamic ? client : null;
}

// ─── Dynamic client registration (RFC 7591) ─────────────────────────

/** Why a redirect URI is unacceptable, or null when it is fine. */
export function redirectUriProblem(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_URI_LENGTH) {
    return 'redirect_uris must be absolute URLs';
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return 'redirect_uris must be absolute URLs';
  }
  const loopback = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !loopback) {
    return 'redirect_uris must use https (or http on localhost / 127.0.0.1 for native apps)';
  }
  if (url.hash || value.includes('#')) return 'redirect_uris must not contain a fragment';
  if (url.username || url.password) return 'redirect_uris must not contain credentials';
  return null;
}

/** Printable, single-line, bounded: the name is self-declared and shown to owners. */
function cleanClientName(raw) {
  const text = String(raw)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_CLIENT_NAME);
  return text || 'MCP client';
}

function parseRegistration(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'invalid_client_metadata', description: 'Registration must be a JSON object' };
  }
  const uris = body.redirect_uris;
  if (!Array.isArray(uris) || uris.length === 0 || uris.length > MAX_REDIRECT_URIS) {
    return { error: 'invalid_redirect_uri', description: `redirect_uris must list 1 to ${MAX_REDIRECT_URIS} URLs` };
  }
  for (const uri of uris) {
    const problem = redirectUriProblem(uri);
    if (problem) return { error: 'invalid_redirect_uri', description: problem };
  }
  const method = body.token_endpoint_auth_method;
  if (method !== undefined && method !== 'none') {
    return { error: 'invalid_client_metadata', description: 'token_endpoint_auth_method must be "none" (public clients with PKCE)' };
  }
  const grants = body.grant_types;
  if (grants !== undefined && (!Array.isArray(grants) || !grants.includes('authorization_code')
    || grants.some((g) => g !== 'authorization_code' && g !== 'refresh_token'))) {
    return { error: 'invalid_client_metadata', description: 'grant_types may only be authorization_code and refresh_token' };
  }
  const responses = body.response_types;
  if (responses !== undefined && (!Array.isArray(responses) || responses.some((r) => r !== 'code'))) {
    return { error: 'invalid_client_metadata', description: 'response_types must be ["code"]' };
  }
  if (body.client_name !== undefined && typeof body.client_name !== 'string') {
    return { error: 'invalid_client_metadata', description: 'client_name must be a string' };
  }
  if (body.scope !== undefined) {
    if (typeof body.scope !== 'string') {
      return { error: 'invalid_client_metadata', description: 'scope must be a space-separated string' };
    }
    const outside = body.scope.split(' ').filter((s) => s && !MCP_AGENT_SCOPES.includes(s));
    if (outside.length) {
      return { error: 'invalid_client_metadata', description: `scope not available to connectors: ${outside.join(', ')}` };
    }
  }
  return {
    value: {
      name: cleanClientName(body.client_name ?? ''),
      redirectUris: [...new Set(uris)],
    },
  };
}

// Anonymous by design (connectors register before anyone signs in), so the
// bucket is per IP. Hosted connectors share egress addresses, so it has to
// fit a burst of real users; each registration is one small Convex row.
const registerLimit = rateLimit({
  family: 'oauth.register',
  limits: {
    anon:    { capacity: 60, refillPerSec: 60 / 3600 },
    free:    { capacity: 60, refillPerSec: 60 / 3600 },
    starter: { capacity: 60, refillPerSec: 60 / 3600 },
    builder: { capacity: 60, refillPerSec: 60 / 3600 },
    pro:     { capacity: 60, refillPerSec: 60 / 3600 },
  },
});

router.post(paths('/oauth/register'), registerLimit, async (req, res) => {
  const parsed = parseRegistration(req.body);
  if (parsed.error) return oauthError(res, 400, parsed.error, parsed.description);

  const internal = await getInternal();
  if (!internal?.oauth?.createClient) return oauthError(res, 503, 'server_error', 'Registration unavailable');

  const clientId = `mcp_${randomBytes(18).toString('base64url')}`;
  try {
    await convexMutation(internal.oauth.createClient, {
      clientId,
      name: parsed.value.name,
      redirectUris: parsed.value.redirectUris,
      scopes: [...MCP_AGENT_SCOPES],
      dynamic: true,
    });
  } catch (err) {
    log.error('Client registration failed', { error: err.message });
    return oauthError(res, 500, 'server_error', 'Registration failed');
  }

  log.info('Connector registered', { client_id: clientId, redirect_hosts: parsed.value.redirectUris.map((u) => new URL(u).host) });
  res.set('Cache-Control', 'no-store');
  return res.status(201).json({
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: parsed.value.name,
    redirect_uris: parsed.value.redirectUris,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
    scope: MCP_AGENT_SCOPES.join(' '),
  });
});

// ─── Consent (behind the /oauth/authorize page) ─────────────────────

// The consent token is the CSRF defence and the carrier of the request: it is
// minted only for a signed-in owner by the credentialed GET (which a foreign
// origin cannot read), and the POST takes every parameter from it rather
// than from the body, so nothing can be swapped between showing and approving.
function signConsent(claims) {
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = createHmac('sha256', getJwtSecret()).update(`mcp-consent.${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

function readConsent(token) {
  if (typeof token !== 'string') return null;
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const expected = createHmac('sha256', getJwtSecret()).update(`mcp-consent.${payload}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return claims.exp > Date.now() ? claims : null;
  } catch {
    return null;
  }
}

/** Validate an authorization request; errors are shown, never redirected. */
async function checkAuthorizationRequest(internal, query) {
  const client = await getConnectorClient(internal, query.client_id);
  if (!client) return { error: 'invalid_client', description: 'Unknown client. Remove the connector and add it again.' };
  // Exact string match against what was registered: no prefixes, no ports.
  if (typeof query.redirect_uri !== 'string' || !client.redirectUris.includes(query.redirect_uri)) {
    return { error: 'invalid_redirect_uri', description: 'The redirect address is not registered for this client.' };
  }
  if (query.response_type !== 'code') {
    return { error: 'unsupported_response_type', description: 'Only response_type=code is supported.' };
  }
  if (query.code_challenge_method !== 'S256' || !PKCE_VALUE.test(String(query.code_challenge || ''))) {
    return { error: 'invalid_request', description: 'PKCE is required: send code_challenge with code_challenge_method=S256.' };
  }
  if (query.resource !== undefined && !isMcpResource(query.resource)) {
    return { error: 'invalid_target', description: `This server only issues tokens for ${mcpResource()}.` };
  }
  const requested = typeof query.scope === 'string' && query.scope.trim()
    ? [...new Set(query.scope.split(' ').filter(Boolean))]
    : [...client.scopes];
  const outside = requested.filter((s) => !client.scopes.includes(s));
  if (outside.length) return { error: 'invalid_scope', description: `Not available to connectors: ${outside.join(', ')}` };
  if (typeof query.state === 'string' && query.state.length > 1024) {
    return { error: 'invalid_request', description: 'state is too long.' };
  }
  return {
    client,
    scopes: MCP_AGENT_SCOPES.filter((s) => requested.includes(s)),
    state: typeof query.state === 'string' ? query.state : null,
  };
}

function redirectWith(redirectUri, params) {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== null && value !== undefined) url.searchParams.set(key, value);
  }
  return url.toString();
}

router.get(paths('/oauth/connect'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const userId = await getSessionExternalId(req);
  if (!userId) return oauthError(res, 401, 'login_required', 'Sign in to continue.');

  const internal = await getInternal();
  if (!internal?.oauth?.getClient) return oauthError(res, 503, 'server_error', 'Authorization unavailable');

  const checked = await checkAuthorizationRequest(internal, req.query || {});
  if (checked.error) return oauthError(res, 400, checked.error, checked.description);

  const { client, scopes, state } = checked;
  const consentToken = signConsent({
    u: userId,
    c: client.clientId,
    r: req.query.redirect_uri,
    cc: req.query.code_challenge,
    s: scopes,
    st: state,
    exp: Date.now() + CONSENT_TTL_MS,
  });
  return res.json({
    client_id: client.clientId,
    client_name: client.name,
    redirect_uri: req.query.redirect_uri,
    redirect_host: new URL(req.query.redirect_uri).host,
    resource: mcpResource(),
    scopes,
    permissions: scopes.map((s) => SCOPE_WORDING[s]),
    consent_token: consentToken,
  });
});

router.post(paths('/oauth/connect'), async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const userId = await getSessionExternalId(req);
  if (!userId) return oauthError(res, 401, 'login_required', 'Sign in to continue.');

  const claims = readConsent(req.body?.consent_token);
  if (!claims) return oauthError(res, 400, 'invalid_request', 'This approval page expired. Start the connection again.');
  if (claims.u !== userId) return oauthError(res, 403, 'access_denied', 'This approval belongs to another account.');

  const iss = publicOrigin();
  if (req.body?.approve !== true) {
    log.info('Connector denied', { client_id: claims.c, user_id: userId });
    return res.json({ redirect_to: redirectWith(claims.r, { error: 'access_denied', state: claims.st, iss }) });
  }

  const budget = parseBudgetCredits(req.body?.budget_credits ?? null);
  if (budget.error) return oauthError(res, 400, 'invalid_request', budget.error);

  const internal = await getInternal();
  if (!internal?.oauth?.createCode) return oauthError(res, 503, 'server_error', 'Authorization unavailable');
  // The client may have been removed since the page loaded.
  const client = await getConnectorClient(internal, claims.c);
  if (!client || !client.redirectUris.includes(claims.r)) {
    return oauthError(res, 400, 'invalid_client', 'Unknown client. Remove the connector and add it again.');
  }
  const user = await convexQuery(internal.users.getByExternalIdInternal, { externalId: userId });
  if (!user) return oauthError(res, 400, 'invalid_request', 'Unknown user');

  const code = randomBytes(32).toString('hex');
  await convexMutation(internal.oauth.createCode, {
    code,
    clientId: client.clientId,
    userId,
    codeChallenge: claims.cc,
    redirectUri: claims.r,
    scopes: claims.s,
    resource: mcpResource(),
    budgetCredits: budget.value,
  });
  log.info('Connector approved', { client_id: client.clientId, user_id: userId, scopes: claims.s, budget_credits: budget.value });
  return res.json({ redirect_to: redirectWith(claims.r, { code, state: claims.st, iss }) });
});

// ─── Token endpoint (connector clients) ─────────────────────────────

function pkceMatches(verifier, challenge) {
  const computed = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const expected = Buffer.from(String(challenge));
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

// The grant a code exchange issues tokens under. Reconnecting a client the
// user already approved reuses that grant (convex apiKeys.upsertConnectorGrant)
// with the newly chosen limit, so spend carries over and Settings lists one app.
async function createGrant(internal, { userId, client, scopes, budgetCredits }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const prefix = `${GRANT_PREFIX_TAG}${randomBytes(12).toString('base64url')}`.slice(0, GRANT_PREFIX_LEN);
    try {
      const grant = await convexMutation(internal.apiKeys.upsertConnectorGrant, {
        userId,
        // A hash of a secret nobody ever sees: the row can never be used as a key.
        keyHash: hashKey(randomBytes(32).toString('base64url')),
        prefix,
        name: client.name,
        scopes,
        createdAt: Date.now(),
        budgetCredits,
        oauthClientId: client.clientId,
      });
      return grant;
    } catch (err) {
      if (!/collision/i.test(err.message) || attempt === 2) throw err;
    }
  }
  return null;
}

async function issueTokens(internal, res, { userId, clientId, scopes, grantPrefix }) {
  const accessToken = createJWT({
    sub: userId, client_id: clientId, scopes, aud: mcpResource(), gid: grantPrefix,
  }, ACCESS_TOKEN_TTL);
  const refreshToken = randomBytes(32).toString('hex');
  await convexMutation(internal.oauth.createToken, {
    userId, clientId, refreshToken, scopes, grantPrefix, resource: mcpResource(),
  });
  res.set('Cache-Control', 'no-store');
  res.set('Pragma', 'no-cache');
  return res.json({
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL,
    refresh_token: refreshToken,
    scope: scopes.join(' '),
  });
}

async function exchangeCode(internal, client, body, res) {
  const { code, code_verifier: verifier, redirect_uri: redirectUri } = body;
  if (!code || !redirectUri || !verifier) {
    return oauthError(res, 400, 'invalid_request', 'code, code_verifier and redirect_uri are required');
  }
  if (!PKCE_VALUE.test(String(verifier))) {
    return oauthError(res, 400, 'invalid_request', 'code_verifier must be 43-128 unreserved characters');
  }
  if (body.resource !== undefined && !isMcpResource(body.resource)) {
    return oauthError(res, 400, 'invalid_target', `This server only issues tokens for ${mcpResource()}`);
  }

  const consumed = await convexMutation(internal.oauth.consumeCode, { code: String(code), clientId: client.clientId });
  if (!consumed || !isMcpResource(consumed.resource)) {
    return oauthError(res, 400, 'invalid_grant', 'Invalid, expired, or already used authorization code');
  }
  if (!pkceMatches(verifier, consumed.codeChallenge)) {
    log.warn('Connector PKCE verification failed', { client_id: client.clientId });
    return oauthError(res, 400, 'invalid_grant', 'PKCE verification failed');
  }
  if (redirectUri !== consumed.redirectUri) {
    return oauthError(res, 400, 'invalid_grant', 'redirect_uri does not match the authorization request');
  }

  const grant = await createGrant(internal, {
    userId: consumed.userId, client, scopes: consumed.scopes, budgetCredits: consumed.budgetCredits ?? null,
  });
  const grantPrefix = grant.prefix;
  log.info(grant.reused ? 'Connector grant reused' : 'Connector grant created', {
    client_id: client.clientId, user_id: consumed.userId, grant: grantPrefix,
  });
  return issueTokens(internal, res, {
    userId: consumed.userId, clientId: client.clientId, scopes: consumed.scopes, grantPrefix,
  });
}

async function refresh(internal, client, body, res) {
  if (!body.refresh_token) return oauthError(res, 400, 'invalid_request', 'refresh_token is required');
  if (body.resource !== undefined && !isMcpResource(body.resource)) {
    return oauthError(res, 400, 'invalid_target', `This server only issues tokens for ${mcpResource()}`);
  }
  const consumed = await convexMutation(internal.oauth.consumeRefreshToken, {
    refreshToken: String(body.refresh_token), clientId: client.clientId,
  });
  if (consumed?.reused) {
    // Convex already revoked the grant and every token under it (RFC 9700).
    log.warn('Connector refresh token reused — grant revoked', { client_id: client.clientId });
    return oauthError(res, 400, 'invalid_grant',
      'This refresh token was already used, so the connection was revoked. Reconnect to continue.');
  }
  if (!consumed?.grantPrefix) return oauthError(res, 400, 'invalid_grant', 'Invalid or expired refresh token');

  const grant = await convexQuery(internal.apiKeys.getByPrefix, { prefix: consumed.grantPrefix });
  if (!grant || grant.revokedAt || grant.userId !== consumed.userId || grant.oauthClientId !== client.clientId) {
    return oauthError(res, 400, 'invalid_grant', 'This connection was revoked');
  }
  const held = new Set(grant.scopes || []);
  const scopes = consumed.scopes.filter((s) => held.has(s));
  return issueTokens(internal, res, {
    userId: consumed.userId, clientId: client.clientId, scopes, grantPrefix: consumed.grantPrefix,
  });
}

// Runs ahead of the first-party token endpoint. Only connector client ids
// (mcp_…) are handled here; everything else continues to routes/oauth.js.
const tokenLimit = rateLimit({ family: 'oauth.token' });
const isConnectorRequest = (req) => typeof req.body?.client_id === 'string' && req.body.client_id.startsWith('mcp_');

router.post(paths('/oauth/token'), formParser, (req, res, next) => (
  isConnectorRequest(req) ? tokenLimit(req, res, next) : next('route')
), async (req, res) => {
  const body = req.body;
  try {
    const internal = await getInternal();
    if (!internal?.oauth?.getClient) return oauthError(res, 503, 'server_error', 'OAuth service unavailable');
    const client = await getConnectorClient(internal, body.client_id);
    if (!client) return oauthError(res, 401, 'invalid_client', 'Unknown client');

    if (body.grant_type === 'authorization_code') return await exchangeCode(internal, client, body, res);
    if (body.grant_type === 'refresh_token') return await refresh(internal, client, body, res);
    return oauthError(res, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
  } catch (err) {
    log.error('Connector token error', { error: err.message });
    return oauthError(res, 500, 'server_error', 'Token request failed');
  }
});

export default router;
