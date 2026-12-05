/**
 * x402: the agent payment rail for POST /api/v1/builds.
 *
 * A caller with credentials (X-API-Key / Bearer) goes through the ordinary
 * API-key check. A caller with none gets an HTTP 402 challenge; one settled
 * USDC payment (x402 v2, "exact" scheme, upfront flow — settled BEFORE the
 * handler runs) provisions a wallet-keyed account `x402:<address>` with the
 * purchased credits and an API key, and the request proceeds as that account.
 * Everything downstream — idempotency, budgets, ownership, MCP — is unchanged.
 *
 * Top-up: a caller whose key belongs to such a wallet account (`x402:<address>`)
 * and whose credits are gone gets the same 402 challenge instead of a dead
 * end, and a settled payment on that request adds credits to the EXISTING
 * account — no second account, no second key. The response carries the
 * receipt without an apiKey.
 *
 * Replay: the facilitator rejects a reused EIP-3009 nonce on-chain; this gate
 * additionally claims each settled transaction once (Redis SET NX) so a race
 * cannot provision the same payment twice.
 *
 * The SDK is reached only through `http` (process + settlementHeaders) so the
 * decision logic is testable without a facilitator.
 */
import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { createLogger } from '../lib/logger.js';
import { requireApiKey as realRequireApiKey } from './apiKeyAuth.js';

const requireSync = createRequire(import.meta.url);
const log = createLogger('x402');

export const PAYMENT_SIGNATURE_HEADER = 'payment-signature';
const LEGACY_PAYMENT_HEADER = 'x-payment';
const TESTNET_FACILITATOR = 'https://x402.org/facilitator';
const BASE_MAINNET = 'eip155:8453';
const BASE_SEPOLIA = 'eip155:84532';
const CLAIM_TTL_SECONDS = 7 * 24 * 60 * 60;
const DEFAULT_APP_URL = 'https://codebase.design';
const AGENT_DOCS_PATH = '/agents';
/** What a paid wallet may do with the key it is handed. */
// A paying agent must be able to follow what it bought: deploy status and
// history (deploys:read) and its credit balance (billing:read), not only start them.
export const X402_KEY_SCOPES = Object.freeze(['builds:read', 'builds:write', 'projects:read', 'projects:write', 'deploys:read', 'deploys:write', 'billing:read']);

const truthy = (v) => ['1', 'true', 'yes', 'on'].includes(String(v ?? '').trim().toLowerCase());
const hasCredentials = (req) => Boolean(req.headers['x-api-key'] || req.headers.authorization);
const paymentHeaderOf = (req) => req.headers[PAYMENT_SIGNATURE_HEADER] || req.headers[LEGACY_PAYMENT_HEADER] || undefined;
/** Accounts provisioned by this gate are keyed by the paying wallet. */
export const isX402Account = (userId) => typeof userId === 'string' && userId.startsWith('x402:');
/** The model a build request asks for, as builds.js reads it; null means the default. */
const requestedModel = (req) => (typeof req.body?.model === 'string' && req.body.model.trim() ? req.body.model : null);

/** The same request with no payment header: asks the SDK for a fresh offer without spending one. */
function withoutPayment(req) {
  if (!paymentHeaderOf(req)) return req;
  const headers = { ...req.headers };
  delete headers[PAYMENT_SIGNATURE_HEADER];
  delete headers[LEGACY_PAYMENT_HEADER];
  const view = Object.create(req);
  view.headers = headers;
  view.header = (name) => headers[String(name).toLowerCase()];
  view.get = view.header;
  return view;
}

// Facilitator error codes → the short reason an agent can act on. First match wins.
const FAILURE_REASONS = [
  [/insufficient_(balance|funds)|exceeds_balance/, 'insufficient_balance', 'The paying wallet does not hold enough USDC for this payment; fund it and pay again.'],
  [/nonce_already_used|already_used|replay/, 'authorization_reused', 'This payment authorization was already used; sign a new one and pay again.'],
  [/valid_before|deadline_expired|expired/, 'authorization_expired', 'The payment authorization expired before it settled; sign a new one and pay again.'],
  [/valid_after/, 'authorization_not_yet_valid', 'The payment authorization is not valid yet; check the signing clock and pay again.'],
  [/signature/, 'invalid_signature', 'The payment signature did not verify; sign the offer again with the paying wallet.'],
  [/allowance/, 'allowance_required', 'The paying wallet has not approved the token transfer; approve it and pay again.'],
  [/value|amount/, 'wrong_amount', 'The signed amount does not match the offer; pay the amount in PAYMENT-REQUIRED.'],
  [/recipient|receiver|spender|pay_?to/, 'wrong_recipient', 'The payment was signed to the wrong recipient; pay the address in PAYMENT-REQUIRED.'],
  [/network|scheme|token_|eip712|eip3009|no matching/i, 'unsupported_payment', 'The payment does not match an accepted network, asset or scheme; pay one of the offers in PAYMENT-REQUIRED.'],
  [/simulation_failed|transaction_failed|transaction_state/, 'settlement_failed', 'The payment could not be settled on-chain; nothing was charged, pay again.'],
];
/** @returns {{ reason: string, message: string }} never the facilitator's raw text */
export function paymentFailureReason(code) {
  const raw = String(code ?? '');
  for (const [pattern, reason, message] of FAILURE_REASONS) if (pattern.test(raw)) return { reason, message };
  return { reason: 'payment_rejected', message: 'The payment was rejected; nothing was charged. Sign the offer in PAYMENT-REQUIRED and pay again.' };
}
const headerOf = (headers, name) => Object.entries(headers || {}).find(([k]) => k.toLowerCase() === name)?.[1];

/**
 * @returns {null | { payTo: string, network: string, price: string, creditsPerPayment: number, usesCdp: boolean, facilitatorUrl: string|null }}
 */
export function x402Config(env = process.env) {
  if (!truthy(env.X402_ENABLED)) return null;
  const payTo = String(env.X402_PAY_TO ?? '').trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(payTo)) return null;
  const usesCdp = Boolean(String(env.CDP_API_KEY_ID ?? '').trim() && String(env.CDP_API_KEY_SECRET ?? '').trim());
  const explicitFacilitator = String(env.X402_FACILITATOR_URL ?? '').trim() || null;
  let network = String(env.X402_NETWORK ?? '').trim() || BASE_MAINNET;
  // The public facilitator only settles testnets: without CDP keys or an
  // explicit facilitator, a mainnet network would challenge for money that
  // can never settle.
  if (!usesCdp && !explicitFacilitator && network === BASE_MAINNET) network = BASE_SEPOLIA;
  const credits = Number.parseInt(String(env.X402_CREDITS_PER_PAYMENT ?? ''), 10);
  return {
    payTo,
    network,
    price: String(env.X402_PRICE_USD ?? '').trim() || '$1.00',
    creditsPerPayment: Number.isFinite(credits) && credits > 0 ? credits : 200,
    usesCdp,
    facilitatorUrl: usesCdp ? null : (explicitFacilitator || TESTNET_FACILITATOR),
  };
}

/** Route config for the SDK's HTTP resource server; the only paid route. */
export function x402RouteConfig(config, { baseUrl }) {
  const root = String(baseUrl).replace(/\/+$/, '');
  return {
    'POST /api/v1/builds': {
      resource: `${root}/api/v1/builds`,
      accepts: [{
        scheme: 'exact',
        network: config.network,
        payTo: config.payTo,
        price: config.price,
        maxTimeoutSeconds: 300,
        extra: { paymentFlow: 'upfront' },
      }],
      description: `Build a web app from a prompt. One payment buys ${config.creditsPerPayment} credits on a wallet-keyed Codebase account and returns an API key for status, preview, follow-ups and source export.`,
      mimeType: 'application/json',
      extensions: {
        ...declareDiscovery(root, config),
        ...declarePaymentIdentifier(),
      },
    },
  };
}

// Extension declarations are plain data from CJS packages; loaded on first
// use so gate unit tests never touch the SDK.
function declareDiscovery(root, config) {
  const { declareDiscoveryExtension } = requireSync('@x402/extensions/bazaar');
  return declareDiscoveryExtension({
    bodyType: 'json',
    input: { prompt: 'A habit tracker with daily streaks and a weekly progress chart' },
    inputSchema: {
      properties: {
        prompt: { type: 'string', description: 'What to build, in plain language (≤ 50,000 chars)' },
        scaffold: { type: 'string', description: 'Optional scaffold id, e.g. scaffold-react, scaffold-next, scaffold-base' },
        recipe: { type: 'string', enum: ['payments', 'social', 'game', 'mint'], description: 'Base app recipe; only with scaffold: scaffold-base' },
        model: { type: 'string', description: 'Optional model id; omit for Codebase Auto routing' },
      },
      required: ['prompt'],
    },
    output: {
      example: {
        sessionId: '3f1c0b2e-…', status: 'accepted', statusUrl: `${root}/api/v1/builds/3f1c0b2e-…/status`,
        x402: { apiKey: 'cb_live_…', creditsGranted: config.creditsPerPayment, creditsBalance: config.creditsPerPayment, payer: '0x…', transaction: '0x…', network: config.network },
      },
    },
  });
}
function declarePaymentIdentifier() {
  const { PAYMENT_IDENTIFIER, declarePaymentIdentifierExtension } = requireSync('@x402/extensions/payment-identifier');
  return { [PAYMENT_IDENTIFIER]: declarePaymentIdentifierExtension(false) };
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof x402Config>} deps.config
 * @param {{ process(req): Promise<object>, settlementHeaders(settleResponse): Record<string,string>|Promise<Record<string,string>> }} deps.http
 * @param {{ claim(id: string): Promise<boolean>, release(id: string): Promise<void> }} deps.store
 * @param {(payment: { payer: string, network: string, transaction: string, amount: string|null, credits: number }) => Promise<{ userId: string, apiKey: { raw: string, prefix: string, scopes: string[], environment: string }, creditsGranted: number, creditsBalance: number|null }>} deps.provision
 * @param {(payment: { userId: string, payer: string, network: string, transaction: string, amount: string|null, credits: number }) => Promise<{ creditsGranted: number, creditsBalance: number|null }>} [deps.topUp]
 *   Adds credits to an existing wallet account; required for the top-up rail.
 * @param {(userId: string, modelId: string|null) => Promise<{ allowed: boolean, code?: string, creditsRemaining?: number }>} [deps.buildAllowance]
 *   The build route's own credit verdict for this account and model (credits.checkBuildAllowed);
 *   an `insufficient-credits` refusal is what turns a wallet account's request into a challenge.
 * @param {typeof realRequireApiKey} [deps.requireApiKey]
 */
export function createX402Gate({ config, http, store, provision, topUp = null, buildAllowance = null, requireApiKey = realRequireApiKey, logger = log }) {
  const docsUrl = `${DEFAULT_APP_URL}${AGENT_DOCS_PATH}`;
  const topUpEnabled = Boolean(config && topUp && buildAllowance);

  /** Carries the handler's JSON answer with the receipt attached once. */
  function attachReceipt(req, res, receipt) {
    req.x402 = receipt;
    const json = res.json.bind(res);
    res.json = (body) => json(body && typeof body === 'object' && !Array.isArray(body) ? { ...body, x402: receipt } : body);
  }

  /**
   * Runs the facilitator for this request. Resolves to a settled payment
   * `{ payer, network, transaction, amount, claimId }`, or null once the
   * response has been written (challenge, settlement failure, or outage).
   * `unpaid` is the body sent back when no payment header was present.
   */
  async function settle(req, res, { unpaid, alreadyUsed }) {
    let result;
    try {
      result = await http.process(req);
    } catch (err) {
      logger.error('x402: facilitator request failed', { error: err.message });
      res.status(503).json({ error: 'payment_unavailable', message: 'Payment verification is temporarily unavailable; retry shortly or use an API key.' });
      return null;
    }

    if (result.type === 'payment-error') {
      if (paymentHeaderOf(req)) return paymentFailed(req, res, result, unpaid);
      const { status, headers, body } = result.response;
      res.status(status).set(headers || {});
      res.json({ ...(body && typeof body === 'object' ? body : {}), ...unpaid });
      return null;
    }
    if (result.type !== 'payment-verified') return { passthrough: true };

    const settlement = result.beforeHandlerSettlement?.result;
    if (!settlement?.success || !settlement.transaction || !settlement.payer) {
      logger.warn('x402: verified payment without a settlement receipt', { flow: result.beforeHandlerSettlement?.flow ?? null });
      res.status(402).json({ error: 'payment_not_settled', message: 'The payment was not settled; nothing was charged. Retry the request.' });
      return null;
    }

    const payer = String(settlement.payer).toLowerCase();
    const network = settlement.network || result.paymentRequirements?.network || config.network;
    const transaction = String(settlement.transaction);
    const claimId = `${network}:${transaction}`;
    res.set(await http.settlementHeaders(settlement));

    if (!(await store.claim(claimId))) {
      res.status(409).json({ error: 'payment_already_used', transaction, message: alreadyUsed });
      return null;
    }
    return { payer, network, transaction, claimId, amount: settlement.amount ?? result.paymentRequirements?.amount ?? null };
  }

  /**
   * A payment that failed verify or settle: a readable reason instead of the
   * SDK's empty body, and the offer again so the agent can sign a new one.
   */
  async function paymentFailed(req, res, result, unpaid) {
    const { headers } = result.response;
    const { reason, message } = paymentFailureReason(result.failureCode ?? result.response.body?.error);
    let offerHeaders = {};
    if (!headerOf(headers, 'payment-required')) {
      try {
        const fresh = await http.process(withoutPayment(req));
        if (fresh?.type === 'payment-error') offerHeaders = fresh.response.headers || {};
      } catch (err) {
        logger.warn('x402: could not restate the offer after a failed payment', { error: err.message });
      }
    }
    logger.warn('x402: payment failed', { reason, code: result.failureCode ?? null });
    res.status(402).set({ ...(headers || {}), ...offerHeaders });
    res.json({ error: 'payment_failed', reason, message, ...(unpaid.code ? { code: unpaid.code } : {}), offer: unpaid.offer });
    return null;
  }

  const topUpUnpaid = () => ({
    error: 'payment_required',
    code: 'insufficient-credits',
    message: `This account does not have enough credits for this build. Pay ${config.price} in USDC on ${config.network} with an x402 client on this same request to add ${config.creditsPerPayment} credits; your API key stays the same.`,
    offer: { price: config.price, network: config.network, credits: config.creditsPerPayment, apiKeyIssued: false, topUp: true, docs: docsUrl },
  });

  /**
   * The top-up offer for a wallet account the build route refused for
   * credits. Resolves true once the 402 with PAYMENT-REQUIRED is written,
   * false when x402 is off or the offer cannot be built (caller answers).
   */
  async function topUpChallenge(req, res, extra = {}) {
    if (!config || !isX402Account(req.userId)) return false;
    let result;
    try {
      result = await http.process(withoutPayment(req));
    } catch (err) {
      logger.warn('x402: top-up offer unavailable', { error: err.message });
      return false;
    }
    if (result?.type !== 'payment-error') return false;
    const { status, headers, body } = result.response;
    res.status(status).set(headers || {});
    res.json({ ...(body && typeof body === 'object' ? body : {}), ...extra, ...topUpUnpaid() });
    return true;
  }

  /** No credentials: a settled payment provisions a new wallet account + key. */
  async function provisionFlow(req, res, next, keyCheck) {
    const payment = await settle(req, res, {
      unpaid: {
        error: 'payment_required',
        message: `Pay ${config.price} in USDC on ${config.network} with an x402 client, or send an API key.`,
        offer: { price: config.price, network: config.network, credits: config.creditsPerPayment, apiKeyIssued: true, docs: docsUrl },
      },
      alreadyUsed: 'This payment already provisioned a build account; use the API key it returned.',
    });
    if (!payment) return undefined;
    if (payment.passthrough) return keyCheck(req, res, next);
    const { payer, network, transaction, claimId, amount } = payment;

    let account;
    try {
      account = await provision({ payer, network, transaction, credits: config.creditsPerPayment, amount });
    } catch (err) {
      await store.release(claimId).catch(() => {});
      logger.error('x402: payment settled but account provisioning failed', { payer, network, transaction, error: err.message });
      return res.status(500).json({
        error: 'provisioning_failed',
        payer,
        transaction,
        network,
        message: 'Your payment settled but the account could not be created. Retry with the same payment receipt, or contact support with the transaction hash.',
      });
    }

    req.userId = account.userId;
    req.apiKey = { userId: account.userId, scopes: account.apiKey.scopes, prefix: account.apiKey.prefix, environment: account.apiKey.environment, source: 'x402' };
    logger.info('x402: payment provisioned a build account', { payer, network, transaction, credits: account.creditsGranted, keyPrefix: account.apiKey.prefix });
    // The handler's JSON answer carries the key and receipt so the agent
    // can poll and follow up like any key holder.
    attachReceipt(req, res, { apiKey: account.apiKey.raw, creditsGranted: account.creditsGranted, creditsBalance: account.creditsBalance, payer, transaction, network });
    return next();
  }

  /**
   * Credentials of a wallet account: with a payment header the payment tops
   * up THIS account; without one, a build the route would refuse for credits
   * (same verdict, same model) gets the 402 challenge so the client can pay
   * on the same key instead of being told 402 and stopping.
   */
  async function topUpFlow(req, res, next) {
    const userId = req.userId;
    let verdict = null;
    if (!paymentHeaderOf(req)) {
      try {
        verdict = await buildAllowance(userId, requestedModel(req));
      } catch (err) {
        // The handler's own billing preflight fails closed; nothing to add here.
        logger.warn('x402: credit check unavailable; deferring to the build gate', { userId, error: err.message });
        return next();
      }
      if (verdict?.allowed !== false || verdict.code !== 'insufficient-credits') return next();
    }

    const payment = await settle(req, res, {
      unpaid: {
        ...topUpUnpaid(),
        ...(Number.isFinite(verdict?.creditsRemaining) ? { creditsRemaining: verdict.creditsRemaining } : {}),
      },
      alreadyUsed: 'This payment was already credited; retry the build without a payment header.',
    });
    if (!payment) return undefined;
    if (payment.passthrough) return next();
    const { payer, network, transaction, claimId, amount } = payment;

    let grant;
    try {
      grant = await topUp({ userId, payer, network, transaction, credits: config.creditsPerPayment, amount });
    } catch (err) {
      await store.release(claimId).catch(() => {});
      logger.error('x402: payment settled but the top-up failed', { userId, payer, network, transaction, error: err.message });
      return res.status(500).json({
        error: 'topup_failed',
        payer,
        transaction,
        network,
        message: 'Your payment settled but the credits could not be added. Retry with the same payment receipt, or contact support with the transaction hash.',
      });
    }

    logger.info('x402: payment topped up a wallet account', { userId, payer, network, transaction, credits: grant.creditsGranted });
    attachReceipt(req, res, { creditsGranted: grant.creditsGranted, creditsBalance: grant.creditsBalance, payer, transaction, network });
    return next();
  }

  function x402OrApiKey(opts = {}) {
    const keyCheck = requireApiKey(opts);
    return async (req, res, next) => {
      if (!config) return keyCheck(req, res, next);
      if (!hasCredentials(req)) return provisionFlow(req, res, next, keyCheck);
      if (!topUpEnabled) return keyCheck(req, res, next);
      // The ordinary key check runs first; only a wallet account it accepted
      // is routed through the top-up rail.
      return keyCheck(req, res, (err) => {
        if (err) return next(err);
        if (!isX402Account(req.userId)) return next();
        return topUpFlow(req, res, next).catch(next);
      });
    };
  }
  x402OrApiKey.topUpChallenge = topUpChallenge;
  return x402OrApiKey;
}

// ── Production wiring ────────────────────────────────────────────────────

let httpServerPromise = null;
/** Builds the SDK resource server once per process. */
export function x402HttpServer(config, { baseUrl }) {
  if (httpServerPromise) return httpServerPromise;
  httpServerPromise = (async () => {
    const { x402ResourceServer, x402HTTPResourceServer, HTTPFacilitatorClient } = await import('@x402/core/server');
    const { ExactEvmScheme } = await import('@x402/evm/exact/server');
    const facilitator = config.usesCdp
      ? (await import('../lib/cdpFacilitatorAuth.js')).createCdpFacilitatorClient({
        apiKeyId: process.env.CDP_API_KEY_ID.trim(), apiKeySecret: process.env.CDP_API_KEY_SECRET.trim(),
      })
      : new HTTPFacilitatorClient({ url: config.facilitatorUrl });
    const resourceServer = new x402ResourceServer(facilitator).register(config.network, new ExactEvmScheme());
    const httpServer = new x402HTTPResourceServer(resourceServer, x402RouteConfig(config, { baseUrl }));
    await httpServer.initialize();
    log.info('x402 enabled', { network: config.network, price: config.price, credits: config.creditsPerPayment, facilitator: config.usesCdp ? 'cdp' : config.facilitatorUrl });
    return httpServer;
  })();
  httpServerPromise.catch(() => { httpServerPromise = null; });
  return httpServerPromise;
}

/** Adapts the SDK's HTTP resource server to the gate's two calls. */
export function x402HttpAdapter(getServer) {
  return {
    async process(req) {
      const [server, { ExpressAdapter }] = await Promise.all([getServer(), import('@x402/express')]);
      const paymentHeader = paymentHeaderOf(req);
      const result = await server.processHTTPRequest({
        adapter: new ExpressAdapter(req),
        path: req.path,
        method: req.method,
        paymentHeader,
      });
      if (result.type === 'payment-error' && paymentHeader) await describeFailure(server, result);
      return result;
    },
    async settlementHeaders(settleResponse) {
      return (await getServer()).createSettlementHeaders(settleResponse);
    },
  };
}

/**
 * Lifts the facilitator's error code out of the failure headers onto
 * `result.failureCode`, and rewrites a failed PAYMENT-RESPONSE without its
 * errorMessage (a raw contract-revert dump) before it reaches the client.
 */
async function describeFailure(server, result) {
  const { decodePaymentResponseHeader, decodePaymentRequiredHeader } = await import('@x402/core/http');
  const headers = result.response.headers || {};
  try {
    const receiptKey = Object.keys(headers).find((k) => k.toLowerCase() === 'payment-response');
    if (receiptKey) {
      const { errorMessage: _dump, ...receipt } = decodePaymentResponseHeader(headers[receiptKey]);
      result.failureCode = receipt.errorReason ?? null;
      const clean = server.createSettlementHeaders(receipt);
      delete headers[receiptKey];
      Object.assign(headers, clean);
      result.response.headers = headers;
      return;
    }
    const required = headerOf(headers, 'payment-required');
    if (required) result.failureCode = decodePaymentRequiredHeader(required).error ?? null;
  } catch (err) {
    log.warn('x402: unreadable payment failure headers', { error: err.message });
  }
}

/** Redis-backed one-time claim per settled transaction. */
export function redisClaimStore(getRedis) {
  const key = (id) => `x402:claim:${createHash('sha256').update(id).digest('hex')}`;
  return {
    async claim(id) {
      const ok = await (await getRedis()).set(key(id), '1', 'EX', CLAIM_TTL_SECONDS, 'NX');
      return ok === 'OK';
    },
    async release(id) {
      await (await getRedis()).del(key(id));
    },
  };
}

/** Wallet → account + credits + key, through the same paths Stripe uses. */
export function convexProvisioner({ convexMutation, getInternal, randomBytes = nodeRandomBytes, now = Date.now }) {
  return async ({ payer, network, transaction, credits }) => {
    const userId = `x402:${payer}`;
    const internal = await getInternal();
    await convexMutation(internal.credits.ensureUser, { userId, startingCredits: 0 });
    const grant = await convexMutation(internal.credits.addCredits, {
      userId, credits, sessionId: `x402:${network}:${transaction}`, packId: 'x402',
    });
    const raw = `cb_live_${randomBytes(32).toString('base64url')}`;
    const prefix = raw.slice(0, 12);
    // Lazy: route tests mock apiKeyAuth with requireApiKey only.
    const { hashKey } = await import('./apiKeyAuth.js');
    await convexMutation(internal.apiKeys.create, {
      userId, keyHash: hashKey(raw), prefix, name: `x402 ${network} ${transaction.slice(0, 10)}`,
      scopes: [...X402_KEY_SCOPES], environment: 'live', expiresAt: null, createdAt: now(), budgetCredits: null,
    });
    return {
      userId,
      apiKey: { raw, prefix, scopes: [...X402_KEY_SCOPES], environment: 'live' },
      creditsGranted: grant?.granted ? credits : 0,
      creditsBalance: grant?.newBalance ?? null,
    };
  };
}

/** A later payment on an existing wallet account: credits only, same key. */
export function convexTopUp({ convexMutation, getInternal }) {
  return async ({ userId, network, transaction, credits }) => {
    const internal = await getInternal();
    const grant = await convexMutation(internal.credits.addCredits, {
      userId, credits, sessionId: `x402:${network}:${transaction}`, packId: 'x402',
    });
    return { creditsGranted: grant?.granted ? credits : 0, creditsBalance: grant?.newBalance ?? null };
  };
}

/** The build route's credit verdict, for the model the request names (else the default). */
export function creditBuildAllowance({ checkBuildAllowed, defaultModel }) {
  return async (userId, modelId) => checkBuildAllowed(userId, modelId || (await defaultModel()));
}

let productionGate = null;
function getProductionGate() {
  if (!productionGate) {
    const config = x402Config();
    const baseUrl = process.env.NEXT_PUBLIC_APP_URL || DEFAULT_APP_URL;
    const convexMutation = async (fn, args) => (await import('../lib/convexClient.js')).convexMutation(fn, args);
    const getInternal = async () => (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal;
    productionGate = createX402Gate({
      config,
      http: x402HttpAdapter(() => x402HttpServer(config, { baseUrl })),
      store: redisClaimStore(async () => (await import('../lib/redis.js')).getRedisClient()),
      provision: convexProvisioner({ convexMutation, getInternal }),
      topUp: convexTopUp({ convexMutation, getInternal }),
      buildAllowance: creditBuildAllowance({
        checkBuildAllowed: async (...args) => (await import('../services/creditService.js')).checkBuildAllowed(...args),
        defaultModel: async () => (await import('../providers/registry.js')).DEFAULT_MODEL,
      }),
    });
  }
  return productionGate;
}

/** The middleware builds.js mounts: API key if present, otherwise x402. */
export function x402OrApiKey(opts) {
  return getProductionGate()(opts);
}

/**
 * Belt and braces for the build route: a wallet account it refuses for
 * credits gets the top-up offer rather than a bare 402. False when x402 is
 * off or the account is not a wallet account, so the caller answers plainly.
 */
export function x402TopUpChallenge(req, res, extra) {
  return getProductionGate().topUpChallenge(req, res, extra);
}
