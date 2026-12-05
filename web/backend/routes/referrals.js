/**
 * Referral / Affiliate routes — mounted at /api/referrals.
 * Feature-gated by AFFILIATE_ENABLED env var.
 */
import { Router } from 'express';
import { requireAuthOrSession } from './oauth.js';
import * as referralService from '../services/referralService.js';
import crypto from 'crypto';
import { clientIp } from '../lib/clientIp.js';

const router = Router();

// ─── Cookie parser (minimal — no dependency on cookie-parser) ──────
function parseCookie(header, name) {
  const match = header.split(';').map(s => s.trim()).find(s => s.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

// ─── Auth helper ───────────────────────────────────────────────────
// Extracts userId from the authenticated session. In dev-bypass mode
// (local development only), falls back to the query param so the
// settings panel can exercise the referral flow without a real session.
//
// Three guards on the bypass: NODE_ENV (never prod), DEV_BYPASS_BUILD_LIMITS
// (explicit opt-in), and a loopback-only socket check using
// req.socket.remoteAddress directly (not req.ip, which honours
// X-Forwarded-For under "trust proxy" and is spoofable).
function isLoopbackRequest(req) {
  const remote = req.socket?.remoteAddress || '';
  return remote === '127.0.0.1' || remote === '::1' || remote.startsWith('::ffff:127.');
}

function isDevBypassEnabled(req) {
  return (
    process.env.NODE_ENV !== 'production' &&
    process.env.DEV_BYPASS_BUILD_LIMITS === 'true' &&
    isLoopbackRequest(req)
  );
}

function isDevBypassActive(req) {
  return isDevBypassEnabled(req) && !!req.query.userId;
}

function getUserId(req) {
  const sessionId = req.auth?.sub || req.session?.userId || req.user?.id || null;
  if (sessionId) return sessionId;
  if (isDevBypassActive(req)) return req.query.userId;
  return null;
}

// requireAuthOrSession is middleware, so it answers 401 before the handler
// runs — which left the query-param fallback in getUserId unreachable and made
// every card in the settings panel render "session could not be verified".
// Let a bypass request reach the handler and resolve its user the documented
// way; anything that isn't a bypass still takes the real auth path.
function requireReferralAuth(req, res, next) {
  if (isDevBypassActive(req)) return next();
  return requireAuthOrSession(req, res, next);
}

// Same gate for the routes that carry no userId of their own. Without it the
// panel would still half-fail under dev bypass: its config query sends no
// userId, so the guard above can never match.
function requireReferralAuthNoUser(req, res, next) {
  if (isDevBypassEnabled(req)) return next();
  return requireAuthOrSession(req, res, next);
}

// ─── Anon ID helper ────────────────────────────────────────────────
// Daily-rotating hash of IP + UA — dedup clicks without long-term fingerprinting.
function computeAnonId(req) {
  const ip = clientIp(req);
  const ua = req.headers['user-agent'] || 'unknown';
  const day = new Date().toISOString().slice(0, 10);
  return crypto.createHash('sha256').update(`${ip}:${ua}:${day}`).digest('hex').slice(0, 16);
}

// ─── Authenticated endpoints ───────────────────────────────────────

router.get(['/api/referrals/me', '/referrals/me'], requireReferralAuth, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const stats = await referralService.getMyStats(userId);
    res.json(stats || { code: null, clicks: 0, signups: 0, conversions: 0, hostings: 0, tier: null, nextTier: null });
  } catch (err) {
    console.error('[Referrals] Stats error:', err.message);
    res.status(500).json({ error: 'Failed to fetch referral stats' });
  }
});

router.post(['/api/referrals/me/code', '/referrals/me/code'], requireReferralAuth, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  const { code: customCode } = req.body || {};
  // Dev bypass grants admin privileges (vanity codes allowed). Reuses the same
  // loopback-and-NODE_ENV gate as getUserId — never fires in production.
  const isDevBypass = isDevBypassActive(req);

  try {
    const result = await referralService.generateCode(userId, customCode || undefined, { isAdminIssued: !!isDevBypass });
    res.json(result);
  } catch (err) {
    console.error('[Referrals] Code generation error:', err.message);
    if (err.message.includes('reserved') || err.message.includes('taken') || err.message.includes('4–24') || err.message.includes('Vanity')) {
      return res.status(400).json({ error: err.message });
    }
    if (err.message.includes('not provisioned')) {
      return res.status(400).json({ error: 'Account not yet provisioned. Run a build first to create your account, then try again.' });
    }
    res.status(500).json({ error: 'Failed to generate referral code' });
  }
});

router.get(['/api/referrals/me/events', '/referrals/me/events'], requireReferralAuth, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  const limit = Math.min(parseInt(req.query.limit) || 50, 200);

  try {
    const events = await referralService.getMyEvents(userId, limit);
    res.json({ events });
  } catch (err) {
    console.error('[Referrals] Events error:', err.message);
    res.status(500).json({ error: 'Failed to fetch referral events' });
  }
});

router.get(['/api/referrals/me/graph', '/referrals/me/graph'], requireReferralAuth, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const graph = await referralService.getMyGraph(userId);
    res.json(graph);
  } catch (err) {
    console.error('[Referrals] Graph error:', err.message);
    res.status(500).json({ error: 'Failed to fetch referral graph' });
  }
});

router.get(['/api/referrals/me/rewards', '/referrals/me/rewards'], requireReferralAuth, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const rewards = await referralService.getMyRewards(userId);
    res.json({ rewards });
  } catch (err) {
    console.error('[Referrals] Rewards error:', err.message);
    res.status(500).json({ error: 'Failed to fetch rewards' });
  }
});

// Read the codebase-ref cookie (httpOnly, so the client can't read it directly)
router.get(['/api/referrals/me/pending-ref', '/referrals/me/pending-ref'], requireReferralAuthNoUser, (req, res) => {
  const raw = parseCookie(req.headers.cookie || '', 'codebase-ref');
  res.json({ code: raw || null });
});

// Drain the referral cookie: called by the frontend after login to attribute
// the signup. Works for both OAuth and wallet users. Idempotent — if attribution
// already happened (e.g. from the wallet auth path), Convex no-ops.
router.post(['/api/referrals/attribute-signup', '/referrals/attribute-signup'], requireReferralAuth, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  const code = parseCookie(req.headers.cookie || '', 'codebase-ref');
  if (!code) return res.json({ attributed: false, reason: 'no-cookie' });

  try {
    // Reject self-referrals: a user clicking their own ref link in incognito
    // and signing up a second account would otherwise harvest credit. The
    // Convex internalMutation should ALSO enforce this (defense-in-depth);
    // this is the cheap check at the edge.
    const myStats = await referralService.getMyStats(userId);
    if (myStats?.code && myStats.code.toLowerCase() === code.toLowerCase()) {
      res.clearCookie('codebase-ref', { path: '/' });
      return res.json({ attributed: false, reason: 'self-referral' });
    }

    // Literal specifier (no String() wrapper) so test harnesses can vi.mock
    // this dynamic import. The opaque-for-tsc workaround is unnecessary —
    // this file is plain JS, not TS.
    const generated = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
    const { api, internal } = generated;
    const { convexMutation: mut, convexQuery: q } = await import('../lib/convexClient.js');

    // Resolve the userId string to a Convex users Id
    const user = await q(internal.users.getByExternalIdInternal, { externalId: userId });
    if (!user) return res.json({ attributed: false, reason: 'user-not-found' });

    // attributeSignup is an internalMutation — it's only invokable via the
    // `internal` api surface. The public `api.referrals.attributeSignup`
    // ref does not exist.
    await mut(internal.referrals.attributeSignup, {
      newUserId: user._id,
      referralCode: code,
    });

    // Clear the cookie — attribution consumed
    res.clearCookie('codebase-ref', { path: '/' });
    res.json({ attributed: true });
  } catch (err) {
    console.error('[Referrals] Signup attribution error:', err.message);
    res.status(500).json({ error: 'Failed to attribute signup' });
  }
});

// ─── Config (public — no auth) ────────────────────────────────────

router.get(['/api/referrals/config', '/referrals/config'], requireReferralAuthNoUser, async (_req, res) => {
  try {
    const config = await referralService.getPublicConfig();
    res.json(config);
  } catch (err) {
    console.error('[Referrals] Config fetch error:', err.message);
    res.status(500).json({ error: 'Failed to fetch config' });
  }
});

// ─── Public endpoints ──────────────────────────────────────────────

router.post(['/api/referrals/track/click', '/referrals/track/click'], requireAuthOrSession, async (req, res) => {
  const { code } = req.body || {};
  if (!code || typeof code !== 'string') {
    return res.status(400).json({ error: 'code is required' });
  }

  const anonId = computeAnonId(req);

  try {
    const result = await referralService.trackClick(code, anonId);
    res.json(result);
  } catch (err) {
    console.error('[Referrals] Click tracking error:', err.message);
    res.status(500).json({ error: 'Failed to track click' });
  }
});

router.get(['/api/referrals/:code/validate', '/referrals/:code/validate'], requireAuthOrSession, async (req, res) => {
  const { code } = req.params;
  if (!code) return res.status(400).json({ error: 'code is required' });

  try {
    const result = await referralService.validateCode(code);
    res.json(result);
  } catch (err) {
    console.error('[Referrals] Validation error:', err.message);
    res.status(500).json({ error: 'Failed to validate code' });
  }
});

export default router;
