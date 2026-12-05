#!/usr/bin/env node
/**
 * A local, Base Sepolia-only stand-in for POST /api/v1/builds that runs the
 * production x402 gate against the REAL public facilitator, so the payment
 * rail (offer → pay → key → top-up) can be exercised end to end without
 * Convex, Redis or a build worker. Pair it with scripts/x402-testnet-probe.mjs.
 *
 *   X402_PAY_TO=0x<receiver> node scripts/x402-testnet-harness.mjs
 *
 * Real: x402Config, x402RouteConfig, the SDK resource server built by
 * x402HttpServer (verify + settle through https://x402.org/facilitator, so
 * USDC really moves on Base Sepolia), x402HttpAdapter, and every decision in
 * createX402Gate (challenge, provision, top-up, claim-once).
 * Stubbed in memory: the claim store (Redis), the wallet account + credits +
 * key (Convex, via the gate's provision/topUp/buildAllowance seams), the
 * API-key check (requireApiKey's x-api-key contract only), and the build
 * itself — each build needs and spends X402_HARNESS_BUILD_COST credits
 * (default: one payment's worth), standing in for a model's minimum, so the
 * next keyed request meets the insufficient-credits challenge.
 *
 * Environment: X402_PAY_TO (required), X402_PRICE_USD (default $0.10),
 * X402_CREDITS_PER_PAYMENT (default 100), X402_HARNESS_BUILD_COST,
 * X402_HARNESS_PORT (default 4402). Mainnet and CDP keys are refused.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { createX402Gate, x402Config, x402HttpAdapter, x402HttpServer, X402_KEY_SCOPES } from '../middleware/x402Gate.js';

export const BASE_SEPOLIA = 'eip155:84532';

/** The env the gate reads, pinned to Base Sepolia and the public facilitator. */
export function harnessEnv(env = process.env) {
  if (env.CDP_API_KEY_ID || env.CDP_API_KEY_SECRET) throw new Error('refusing to run with CDP keys set: the harness is testnet-only');
  const network = String(env.X402_NETWORK || BASE_SEPOLIA).trim();
  if (network !== BASE_SEPOLIA) throw new Error(`refusing network ${network}: the harness only runs on ${BASE_SEPOLIA}`);
  return {
    X402_ENABLED: 'true',
    X402_NETWORK: BASE_SEPOLIA,
    X402_PAY_TO: env.X402_PAY_TO,
    X402_PRICE_USD: env.X402_PRICE_USD || '$0.10',
    X402_CREDITS_PER_PAYMENT: env.X402_CREDITS_PER_PAYMENT || '100',
    X402_FACILITATOR_URL: env.X402_FACILITATOR_URL || '',
  };
}

/** Convex + Redis + apiKeyAuth, reduced to what the gate touches. */
export function memoryLedger({ now = Date.now, buildCost = () => 1 } = {}) {
  const claims = new Set();
  const balances = new Map();
  const grants = new Set();
  const keys = new Map();

  const grant = (userId, credits, sessionId) => {
    // Same idempotency as credits.addCredits: one grant per payment.
    if (grants.has(sessionId)) return { granted: false, newBalance: balances.get(userId) ?? 0 };
    grants.add(sessionId);
    const newBalance = (balances.get(userId) ?? 0) + credits;
    balances.set(userId, newBalance);
    return { granted: true, newBalance };
  };

  return {
    store: {
      async claim(id) { if (claims.has(id)) return false; claims.add(id); return true; },
      async release(id) { claims.delete(id); },
    },
    async provision({ payer, network, transaction, credits }) {
      const userId = `x402:${payer}`;
      const g = grant(userId, credits, `x402:${network}:${transaction}`);
      const raw = `cb_test_${randomBytes(24).toString('base64url')}`;
      keys.set(raw, { userId, scopes: [...X402_KEY_SCOPES], createdAt: now() });
      return {
        userId,
        apiKey: { raw, prefix: raw.slice(0, 12), scopes: [...X402_KEY_SCOPES], environment: 'test' },
        creditsGranted: g.granted ? credits : 0,
        creditsBalance: g.newBalance,
      };
    },
    async topUp({ userId, network, transaction, credits }) {
      const g = grant(userId, credits, `x402:${network}:${transaction}`);
      return { creditsGranted: g.granted ? credits : 0, creditsBalance: g.newBalance };
    },
    /** Stands in for credits.checkBuildAllowed: a build needs buildCost() credits. */
    async buildAllowance(userId) {
      const have = balances.get(userId) ?? 0;
      return have >= buildCost() && have > 0
        ? { allowed: true, creditsRemaining: have }
        : { allowed: false, code: 'insufficient-credits', creditsRemaining: have, reason: `A build needs ${buildCost()} credits and you have ${have}.` };
    },
    spend(userId, credits) {
      const left = (balances.get(userId) ?? 0) - credits;
      balances.set(userId, Math.max(0, left));
      return left >= 0;
    },
    requireApiKey({ scopes = [] } = {}) {
      return (req, res, next) => {
        const raw = req.headers['x-api-key'];
        if (!raw) return res.status(401).json({ error: 'API key required. Pass X-API-Key header.' });
        const key = keys.get(String(raw));
        if (!key) return res.status(401).json({ error: 'Invalid API key' });
        if (!scopes.every((s) => key.scopes.includes(s))) return res.status(403).json({ error: `Missing required scope: ${scopes.join(', ')}` });
        req.userId = key.userId;
        req.apiKey = { userId: key.userId, scopes: key.scopes, environment: 'test' };
        return next();
      };
    },
    snapshot() {
      return { accounts: [...balances].map(([userId, credits]) => ({ userId, credits, keys: [...keys.values()].filter((k) => k.userId === userId).length })), claims: claims.size };
    },
  };
}

/**
 * @param {{ env?: Record<string,string|undefined>, baseUrl: string, http?: object, buildCost?: number }} opts
 *   `http` defaults to the real SDK adapter (live facilitator); tests pass a fake.
 */
export function createHarnessApp({ env = process.env, baseUrl, http, buildCost } = {}) {
  const config = x402Config(harnessEnv(env));
  if (!config) throw new Error('X402_PAY_TO must be a 0x address (the receiving wallet)');
  const cost = Number.isFinite(buildCost) ? buildCost : (Number.parseInt(env.X402_HARNESS_BUILD_COST ?? '', 10) || config.creditsPerPayment);
  const ledger = memoryLedger({ buildCost: () => cost });
  const gate = createX402Gate({
    config,
    http: http ?? x402HttpAdapter(() => x402HttpServer(config, { baseUrl })),
    store: ledger.store,
    provision: ledger.provision,
    topUp: ledger.topUp,
    buildAllowance: ledger.buildAllowance,
    requireApiKey: ledger.requireApiKey,
  });

  const builds = new Map();
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.post('/api/v1/builds', gate({ scopes: ['builds:write'] }), async (req, res) => {
    const { prompt } = req.body || {};
    if (!prompt || typeof prompt !== 'string') return res.status(400).json({ error: 'prompt is required' });
    // The route's own preflight, as builds.js denyBuildCreation answers it.
    const verdict = await ledger.buildAllowance(req.userId);
    if (!verdict.allowed) {
      if (await gate.topUpChallenge(req, res, { error_description: verdict.reason, creditsRemaining: verdict.creditsRemaining })) return undefined;
      return res.status(402).json({ error: verdict.code, code: verdict.code, error_description: verdict.reason });
    }
    ledger.spend(req.userId, cost);
    const sessionId = randomUUID();
    builds.set(sessionId, { userId: req.userId, prompt });
    return res.status(202).json({
      sessionId, status: 'building', continued: false, poll: `/api/v1/builds/${sessionId}/status`, harness: { creditsSpent: cost },
    });
  });

  app.get('/api/v1/builds/:sessionId/status', ledger.requireApiKey({ scopes: ['builds:read'] }), (req, res) => {
    const build = builds.get(req.params.sessionId);
    if (!build || build.userId !== req.userId) return res.status(404).json({ error: 'Build not found' });
    return res.json({ sessionId: req.params.sessionId, status: 'completed', harness: { stubbed: true } });
  });

  app.get('/__harness', (_req, res) => res.json({ config: { ...config }, buildCost: cost, ...ledger.snapshot() }));
  return { app, config, ledger };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const port = Number.parseInt(process.env.X402_HARNESS_PORT || '4402', 10);
  const baseUrl = `http://127.0.0.1:${port}`;
  const { app, config } = createHarnessApp({ baseUrl });
  // Fail before listening if the facilitator does not settle this network.
  await x402HttpServer(config, { baseUrl });
  app.listen(port, '127.0.0.1', () => {
    console.log(`x402 testnet harness on ${baseUrl}: ${config.price} → ${config.creditsPerPayment} credits, payTo ${config.payTo}, ${config.network} via ${config.facilitatorUrl}`);
  });
}
