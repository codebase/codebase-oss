/**
 * Wallet Authentication Routes — Convex-only.
 *
 * POST /auth/wallet/nonce  - generate nonce for wallet signing
 * POST /auth/wallet/verify - verify signature, create/find user, set session cookie
 *
 * Also registered under /api/ prefix for nginx compatibility.
 */
import { Router } from 'express';
import { randomBytes, createHmac, timingSafeEqual } from 'crypto';
import { createPublicClient, http, isAddress } from 'viem';
import { base } from 'viem/chains';
import { createSiweMessage } from 'viem/siwe';
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { getRedisClient } from '../lib/redis.js';
import { requireAuthOrSession } from './oauth.js';
import { rateLimit } from '../middleware/rateLimit.js';
// Wallet-session cookie helpers live in lib/ so routes/oauth.js can use them
// without importing this module (auth.js already imports from oauth.js).
import {
  createSessionToken,
  getSessionSecret,
  getWalletSessionUser,
  verifySessionToken,
} from '../lib/walletSession.js';

export { getWalletSessionUser, verifySessionToken };

// Wallet nonce/verify are unauthenticated and write to Redis / do EC recovery,
// so throttle per-IP to stop nonce-flood / sig-spam (keyed anon by source IP).
const walletAuthLimiter = rateLimit({ family: 'auth.wallet' });
const inviteClaimLimiter = rateLimit({
  family: 'auth.invite',
  limits: {
    anon: { capacity: 10, refillPerSec: 10 / 60 },
    free: { capacity: 20, refillPerSec: 20 / 60 },
    starter: { capacity: 20, refillPerSec: 20 / 60 },
    builder: { capacity: 20, refillPerSec: 20 / 60 },
    pro: { capacity: 20, refillPerSec: 20 / 60 },
  },
});
const INVITE_CODE_COOKIE = 'codebase-invite-code';
const INVITE_COOKIE_MAX_AGE_MS = 15 * 60 * 1000;

const router = Router();
const baseRpcUrl = process.env.BASE_RPC_URL || process.env.NEXT_PUBLIC_BASE_RPC_URL || base.rpcUrls.default.http[0];

// Base public client — used to verify wallet signatures. publicClient.verifyMessage
// handles EOAs, ERC-1271 (deployed smart wallets), and ERC-6492 (undeployed
// counterfactual smart wallets like Coinbase Smart Wallet), which standalone
// recoverMessageAddress cannot.
const walletPublicClient = createPublicClient({
  chain: base,
  transport: http(baseRpcUrl),
});

// Wallet nonces are stored in Redis with a native TTL, which makes them
// durable across PM2 cluster workers and multi-process deployments.
const NONCE_TTL_SECONDS = 5 * 60;
const NONCE_KEY_PREFIX = 'wallet:nonce:';

function configuredWalletOrigin(req) {
  const configured = [
    process.env.WALLET_AUTH_ORIGIN,
    process.env.NEXT_PUBLIC_BASE_URL,
    process.env.PUBLIC_APP_URL,
  ].find((value) => value && !value.startsWith('encrypted:') && !value.includes('://encrypted:'));

  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
    } catch {
      // Fall through to the request origin for local development and tests.
    }
  }

  const host = req.get('host');
  if (!host) throw new Error('Wallet authentication origin unavailable');
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim();
  const protocol = forwardedProto === 'https' || req.secure ? 'https' : 'http';
  return new URL(`${protocol}://${host}`).origin;
}

function buildWalletMessage(address, nonce, origin) {
  const url = new URL(origin);
  return createSiweMessage({
    address,
    chainId: base.id,
    domain: url.host,
    nonce,
    statement: 'Sign in to Codebase.',
    uri: url.origin,
    version: '1',
  });
}


// Lazy-load Convex internal API
let _internal = null;
async function getInternal() {
  if (!_internal) {
    try { _internal = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { /* not generated yet */ }
  }
  return _internal;
}

/**
 * Find or create a user by wallet address.
 */
async function ensureWalletUser(address, referralCode, inviteCode) {
  const normalizedAddress = address.toLowerCase();
  const displayName = `Wallet ${normalizedAddress.slice(0, 6)}...${normalizedAddress.slice(-4)}`;

  const internal = await getInternal();
  if (internal) {
    const admission = await convexMutation(internal.users.authorizeSignIn, {
      externalId: normalizedAddress,
      name: displayName,
      email: `${normalizedAddress}@wallet.codebase`,
      referralCode: referralCode || undefined,
      inviteCode: inviteCode || undefined,
    });
    if (!admission?.allowed) {
      const error = new Error(admission?.reason || 'invite_required');
      error.code = admission?.reason || 'invite_required';
      throw error;
    }
    if (admission?.userId) {
      return { userId: String(admission.userId), name: displayName, walletAddress: normalizedAddress };
    }
  }

  throw new Error('Wallet authentication unavailable (Convex not configured)');
}




/**
 * Express middleware: require a valid, non-expired wallet session cookie.
 * Populates req.walletUser = { userId, walletAddress } on success.
 */
export function requireWalletAuth(req, res, next) {
  const walletUser = getWalletSessionUser(req);
  if (!walletUser) {
    return res.status(401).json({ error: 'Session expired or invalid. Please reconnect your wallet.' });
  }
  req.walletUser = walletUser;
  next();
}

function registerWalletRoutes(prefix = '') {
  const p = prefix === '/' ? '' : prefix.replace(/\/+$/, '');
  const noncePath = p ? `${p}/auth/wallet/nonce` : '/auth/wallet/nonce';
  const verifyPath = p ? `${p}/auth/wallet/verify` : '/auth/wallet/verify';

  router.post(noncePath, walletAuthLimiter, async (req, res) => {
    const { address } = req.body ?? {};
    if (!address || !isAddress(address)) {
      return res.status(400).json({ error: 'Valid wallet address required.' });
    }
    const nonce = randomBytes(16).toString('hex');
    const origin = configuredWalletOrigin(req);
    const normalizedAddress = address.toLowerCase();
    const message = buildWalletMessage(normalizedAddress, nonce, origin);
    const expiresAt = Date.now() + NONCE_TTL_SECONDS * 1000;
    try {
      await getRedisClient().set(
        `${NONCE_KEY_PREFIX}${nonce}`,
        JSON.stringify({ address: normalizedAddress, message }),
        'EX',
        NONCE_TTL_SECONDS,
      );
    } catch (err) {
      console.error('Wallet nonce store error:', err);
      return res.status(503).json({ error: 'Unable to generate nonce. Please try again.' });
    }
    res.json({ nonce, message, expiresAt });
  });

  // Lightweight "am I wallet-authenticated?" check. 200 with the address when
  // the codebase-session cookie is valid, 401 otherwise. The base-builder gate
  // polls this (wallet auth is separate from NextAuth, so useSession can't see it).
  const sessionPath = p ? `${p}/auth/wallet/session` : '/auth/wallet/session';
  router.get(sessionPath, requireWalletAuth, (req, res) => {
    res.json({
      authenticated: true,
      address: req.walletUser.walletAddress,
      userId: req.walletUser.userId,
    });
  });

  router.post(verifyPath, walletAuthLimiter, async (req, res) => {
    try {
      const { nonce, signature, address } = req.body ?? {};
      if (!nonce) return res.status(400).json({ error: 'Nonce expired. Please try again.' });
      if (!signature) return res.status(400).json({ error: 'Missing signature.' });
      if (!address || !isAddress(address)) {
        return res.status(400).json({ error: 'Valid wallet address required.' });
      }

      // Atomically consume the nonce — GETDEL returns null if expired or never issued.
      const consumedRaw = await getRedisClient().getdel(`${NONCE_KEY_PREFIX}${nonce}`);
      if (!consumedRaw) {
        return res.status(400).json({ error: 'Nonce expired. Please try again.' });
      }

      let challenge;
      try {
        challenge = JSON.parse(consumedRaw);
      } catch {
        return res.status(400).json({ error: 'Nonce expired. Please try again.' });
      }
      if (challenge.address !== address.toLowerCase() || typeof challenge.message !== 'string') {
        return res.status(400).json({ error: 'Wallet address does not match this sign-in request.' });
      }

      let valid = false;
      try {
        valid = await walletPublicClient.verifyMessage({ address, message: challenge.message, signature });
      } catch {
        return res.status(400).json({ error: 'Invalid wallet signature.' });
      }
      if (!valid) {
        return res.status(400).json({ error: 'Invalid wallet signature.' });
      }

      // Read referral cookie for attribution on wallet signup
      const refCookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith('codebase-ref='));
      const referralCode = refCookie ? decodeURIComponent(refCookie.slice('codebase-ref='.length)) : undefined;
      const inviteCookie = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(`${INVITE_CODE_COOKIE}=`));
      const inviteCode = inviteCookie ? decodeURIComponent(inviteCookie.slice(`${INVITE_CODE_COOKIE}=`.length)) : undefined;

      const { userId, walletAddress } = await ensureWalletUser(address, referralCode, inviteCode);

      // Clear the referral cookie — attribution consumed
      if (referralCode) res.clearCookie('codebase-ref', { path: '/' });
      if (inviteCode) res.clearCookie(INVITE_CODE_COOKIE, { path: '/' });

      // Create session token and set as cookie
      const token = createSessionToken(userId, walletAddress);

      // Derive cookie domain from env or from the request's Host header.
      // This allows the same code to work on .codebase.design, .codebase.design,
      // and any other domain without code changes — just update COOKIE_DOMAIN env.
      let cookieDomain;
      if (process.env.NODE_ENV === 'production') {
        cookieDomain = process.env.COOKIE_DOMAIN; // e.g. ".codebase.design"
        if (!cookieDomain) {
          // Auto-detect: extract root domain from Host header for wildcard cookie
          const host = req.get('host') || '';
          const parts = host.replace(/:\d+$/, '').split('.');
          if (parts.length >= 2) {
            cookieDomain = `.${parts.slice(-2).join('.')}`;
          }
        }
      }

      res.cookie('codebase-session', token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
        domain: cookieDomain,
      });

      return res.json({ success: true, address: walletAddress, userId });
    } catch (error) {
      console.error('Wallet authentication error:', error);
      if (['invite_required', 'invite_invalid', 'invite_used'].includes(error?.code)) {
        return res.status(403).json({ error: error.code });
      }
      return res.status(500).json({ error: error.message || 'Unable to verify wallet signature.' });
    }
  });
}

registerWalletRoutes('');
registerWalletRoutes('/api');

export const __testUtils = {
  baseRpcUrl,
  getSessionSecret,
  createSessionToken,
  verifySessionToken,
  NONCE_KEY_PREFIX,
};

function cookieValue(req, name) {
  const entry = (req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name}=`));
  if (!entry) return null;
  try { return decodeURIComponent(entry.slice(`${name}=`.length)); }
  catch { return null; }
}

async function validateInviteCode(code) {
  const internal = await getInternal();
  if (!internal) throw new Error('Invite service unavailable');
  return await convexQuery(internal.invites.validateCodeInternal, { code });
}

router.post(['/invites/claim', '/api/invites/claim'], inviteClaimLimiter, async (req, res) => {
  const code = typeof req.body?.code === 'string' ? req.body.code.trim().toLowerCase() : '';
  if (!code) return res.status(400).json({ error: 'invite_required' });
  try {
    const validation = await validateInviteCode(code);
    if (!validation?.valid) {
      const error = validation?.reason === 'already_used' ? 'invite_used' : 'invite_invalid';
      return res.status(400).json({ error });
    }
    res.cookie(INVITE_CODE_COOKIE, code, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: INVITE_COOKIE_MAX_AGE_MS,
    });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[invites/claim] failed:', err.message);
    return res.status(503).json({ error: 'invite_unavailable' });
  }
});

router.get(['/invites/status', '/api/invites/status'], inviteClaimLimiter, async (req, res) => {
  const code = cookieValue(req, INVITE_CODE_COOKIE);
  if (!code) return res.json({ valid: false });
  try {
    const validation = await validateInviteCode(code);
    return res.json({ valid: !!validation?.valid });
  } catch (err) {
    console.error('[invites/status] failed:', err.message);
    return res.status(503).json({ valid: false, error: 'invite_unavailable' });
  }
});

// Server-authenticated entry points for two functions that must NOT be
// browser-reachable (both internalMutations): the caller's externalId is the
// verified session subject, never request input. Mounted here (always-on)
// rather than in the affiliate-gated referrals router.
function getUserId(req) {
  return req.auth?.sub || req.session?.userId || req.user?.id || null;
}

router.post(['/api/user/ensure', '/user/ensure'], requireAuthOrSession, async (req, res) => {
  const externalId = getUserId(req);
  if (!externalId) return res.status(401).json({ error: 'Authentication required' });
  try {
    const internal = await getInternal();
    if (!internal) return res.status(503).json({ error: 'unavailable' });
    const b = req.body || {};
    await convexMutation(internal.users.getOrCreate, {
      externalId,
      name: typeof b.name === 'string' ? b.name : undefined,
      email: typeof b.email === 'string' ? b.email : undefined,
      avatarUrl: typeof b.avatarUrl === 'string' ? b.avatarUrl : undefined,
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[user/ensure] failed:', err.message);
    res.status(500).json({ error: 'ensure failed' });
  }
});

router.post(['/invites/redeem', '/api/invites/redeem'], requireAuthOrSession, async (req, res) => {
  const externalId = getUserId(req);
  if (!externalId) return res.status(401).json({ error: 'Authentication required' });
  const code = req.body?.code;
  if (!code || typeof code !== 'string') return res.status(400).json({ error: 'code is required' });
  try {
    const internal = await getInternal();
    if (!internal) return res.status(503).json({ error: 'unavailable' });
    await convexMutation(internal.invites.redeemCode, { code, redeemerExternalId: externalId });
    res.json({ ok: true });
  } catch (err) {
    console.error('[invites/redeem] failed:', err.message);
    res.status(500).json({ error: 'redeem failed' });
  }
});

export default router;
