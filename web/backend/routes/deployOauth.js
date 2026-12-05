/**
 * Deploy OAuth callbacks — Vercel + Netlify (Q-8).
 *
 * The two providers share an identical shape: frontend redirects the
 * user to the provider consent screen with redirect_uri pointing back
 * here; the provider posts the user back with ?code=; we exchange the
 * code for an access token, encrypt it via tokenCrypto, and upsert the
 * connection row in Convex via internal.deploy.upsertConnection.
 *
 * Reference: .settings/features/feature-one-click-deploy.md
 */
import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { convexMutation } from '../lib/convexClient.js';
import { encrypt } from '../lib/tokenCrypto.js';
import { createLogger } from '../lib/logger.js';
import { getSessionExternalId } from './oauth.js';

const router = Router();
const log = createLogger('DeployOAuth');

const STATE_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes

function stateSecret() {
  const s = process.env.SESSION_SECRET || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!s) throw new Error('No state-signing secret configured');
  return s;
}

// Signed state binds the userId + timestamp with an HMAC the attacker
// cannot forge. The previous unsigned JSON state let any caller
// fabricate { userId: '<victim>', ts: Date.now() } and have the
// callback attach their Vercel/Netlify token to the victim's account.
// Only a workspace path on our own origin may be a return target; anything
// else (absolute URLs, protocol-relative, other routes) falls back to the
// workspace root. The path is signed into state so it cannot be swapped.
const RETURN_TO_RE = /^\/workspace\/[A-Za-z0-9-]{1,64}$/;
export function safeReturnTo(value) {
  return typeof value === 'string' && RETURN_TO_RE.test(value) ? value : null;
}

function signState(userId, returnTo = null) {
  const payload = Buffer.from(JSON.stringify({ userId, ts: Date.now(), ...(returnTo ? { returnTo } : {}) })).toString('base64url');
  const mac = createHmac('sha256', stateSecret()).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

function verifyState(state) {
  if (typeof state !== 'string') return null;
  const dot = state.lastIndexOf('.');
  if (dot < 0) return null;
  const payload = state.slice(0, dot);
  const provided = state.slice(dot + 1);
  let expected;
  try {
    expected = createHmac('sha256', stateSecret()).update(payload).digest('base64url');
  } catch {
    return null;
  }
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let obj;
  try {
    obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!obj?.userId || !obj?.ts) return null;
  if (Date.now() - obj.ts > STATE_MAX_AGE_MS) return null;
  return obj;
}

const PROVIDER_CONFIG = {
  vercel: {
    tokenUrl: 'https://api.vercel.com/v2/oauth/access_token',
    authorizeUrl: 'https://vercel.com/oauth/authorize',
    clientIdEnv: 'VERCEL_CLIENT_ID',
    clientSecretEnv: 'VERCEL_CLIENT_SECRET',
    scope: '',
  },
  netlify: {
    tokenUrl: 'https://api.netlify.com/oauth/token',
    authorizeUrl: 'https://app.netlify.com/authorize',
    clientIdEnv: 'NETLIFY_CLIENT_ID',
    clientSecretEnv: 'NETLIFY_CLIENT_SECRET',
    scope: '',
  },
};

// In production we hard-fail if the URL env vars are unset, so an
// attacker can't craft a Host header that routes the OAuth callback
// (and thus the encrypted-token persistence) through an origin they
// control. Dev/test still falls back to the request's Host for
// localhost convenience.
function appUrl(req) {
  if (process.env.NEXT_PUBLIC_APP_URL) return process.env.NEXT_PUBLIC_APP_URL;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_APP_URL must be set in production');
  }
  return `${req.protocol}://${req.get('host') || 'localhost:3000'}`;
}

// NEXT_PUBLIC_BACKEND_HTTP_URL is the explicit override; deployments set the
// shared NEXT_PUBLIC_BACKEND_HTTP_BASE or PUBLIC_BACKEND_HOST instead. Values
// that are not http(s) URLs (e.g. still-encrypted dotenvx placeholders) are
// skipped rather than trusted.
export function backendUrl(req) {
  for (const raw of [process.env.NEXT_PUBLIC_BACKEND_HTTP_URL, process.env.NEXT_PUBLIC_BACKEND_HTTP_BASE]) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString().replace(/\/+$/, '');
    } catch { /* not a URL — try the next source */ }
  }
  const publicHost = process.env.PUBLIC_BACKEND_HOST;
  if (publicHost && /^[a-z0-9.-]+(:\d+)?$/i.test(publicHost)) return `https://${publicHost}`;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('NEXT_PUBLIC_BACKEND_HTTP_URL, NEXT_PUBLIC_BACKEND_HTTP_BASE, or PUBLIC_BACKEND_HOST must be set in production');
  }
  return `${req.protocol}://${req.get('host')}`;
}

async function upsertConnection(args) {
  // Literal import path so test harnesses can vi.mock this dynamic
  // import. Using a variable specifier defeats Vitest's interception.
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.internal?.deploy?.upsertConnection) {
    throw new Error('Convex internal.deploy.upsertConnection unavailable');
  }
  return convexMutation(mod.internal.deploy.upsertConnection, args);
}

// ─── Start OAuth — redirect to the provider consent screen ──────────
// GET /api/oauth/:provider/start[?returnTo=<path>]
router.get(['/api/oauth/:provider/start', '/oauth/:provider/start'], async (req, res) => {
  const { provider } = req.params;
  const cfg = PROVIDER_CONFIG[provider];
  if (!cfg) return res.status(404).json({ error: 'unknown provider' });

  const clientId = process.env[cfg.clientIdEnv];
  if (!clientId) {
    log.warn(`${provider} OAuth not configured — ${cfg.clientIdEnv} missing`);
    return res.status(503).json({ error: `${provider} deploy is not configured` });
  }

  // The account comes from the signed-in session, never the query. Minting
  // signed state for any ?userId= let an attacker start a flow as the victim,
  // finish it on their own Vercel/Netlify account, and have the victim's
  // browser land the attacker's token on the victim (login CSRF). A legacy
  // ?userId= from old clients is ignored.
  const userId = await getSessionExternalId(req);
  if (!userId) return res.status(401).json({ error: 'sign in to connect a deploy provider' });

  // State carries the userId back through the provider so the callback
  // can attribute the token to the correct account. HMAC-signed and
  // time-bound (10 min) so a third party can't forge a state pointing
  // at a victim's userId; the callback re-checks it against the session.
  // The connect button lives inside a project; without a return path the
  // callback landed on bare /workspace, which mints a fresh empty project and
  // loses the one the user was deploying (product audit B1).
  const state = signState(userId, safeReturnTo(req.query.returnTo));
  const redirectUri = `${backendUrl(req)}/api/oauth/${provider}/callback`;

  const authUrl = new URL(cfg.authorizeUrl);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('state', state);
  if (cfg.scope) authUrl.searchParams.set('scope', cfg.scope);
  authUrl.searchParams.set('response_type', 'code');

  return res.redirect(authUrl.toString());
});

// ─── Callback — exchange code and persist the encrypted token ──────
// GET /api/oauth/:provider/callback?code=<code>&state=<state>
router.get(['/api/oauth/:provider/callback', '/oauth/:provider/callback'], async (req, res) => {
  const { provider } = req.params;
  const cfg = PROVIDER_CONFIG[provider];
  if (!cfg) return res.status(404).send('unknown provider');

  const { code, state, error } = req.query;
  const returnPath = safeReturnTo(verifyState(state)?.returnTo) || '/workspace';
  if (error) {
    log.warn(`${provider} OAuth denied`, { error });
    return res.redirect(`${appUrl(req)}${returnPath}?deploy=oauth-denied&provider=${provider}`);
  }
  if (!code || typeof code !== 'string') {
    return res.status(400).send('missing authorization code');
  }

  const verified = verifyState(state);
  if (!verified) {
    log.warn(`${provider} OAuth state invalid or expired`);
    return res.status(400).send('invalid or expired state');
  }
  const userId = verified.userId;

  // Cross-check against the live session cookie. Without this an
  // attacker can complete the OAuth dance against their own Vercel
  // account while the victim's browser holds the callback URL, then
  // the upsertConnection would attach the attacker's token under the
  // victim's account. Requiring session = state-userId means the
  // callback must run in the same browser that started the flow.
  const sessionUser = await getSessionExternalId(req);
  if (!sessionUser || sessionUser !== userId) {
    log.warn(`${provider} OAuth callback session mismatch`, { hasSession: !!sessionUser });
    return res.status(403).send('session does not match deploy-connect initiator');
  }

  const clientId = process.env[cfg.clientIdEnv];
  const clientSecret = process.env[cfg.clientSecretEnv];
  if (!clientId || !clientSecret) {
    return res.status(503).send(`${provider} deploy is not configured`);
  }

  const redirectUri = `${backendUrl(req)}/api/oauth/${provider}/callback`;

  try {
    const tokenResponse = await fetch(cfg.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
    });

    if (!tokenResponse.ok) {
      const body = await tokenResponse.text();
      log.warn(`${provider} token exchange failed`, { status: tokenResponse.status, body: body.slice(0, 200) });
      return res.redirect(`${appUrl(req)}${returnPath}?deploy=oauth-failed&provider=${provider}`);
    }

    const data = await tokenResponse.json();
    const accessToken = data.access_token;
    if (!accessToken) {
      log.warn(`${provider} response missing access_token`);
      return res.redirect(`${appUrl(req)}${returnPath}?deploy=oauth-failed&provider=${provider}`);
    }

    const encryptedToken = encrypt(accessToken);
    await upsertConnection({
      userId,
      provider,
      accessToken: encryptedToken,
      refreshToken: data.refresh_token ? encrypt(data.refresh_token) : undefined,
      teamId: data.team_id || undefined,
      expiresAt: data.expires_in ? Date.now() + (data.expires_in * 1000) : undefined,
    });

    log.info(`${provider} OAuth connection stored`, { userId });
    return res.redirect(`${appUrl(req)}${returnPath}?deploy=${provider}-connected`);
  } catch (err) {
    log.error(`${provider} OAuth flow error`, { error: err.message });
    return res.redirect(`${appUrl(req)}${returnPath}?deploy=oauth-error&provider=${provider}`);
  }
});

export default router;
