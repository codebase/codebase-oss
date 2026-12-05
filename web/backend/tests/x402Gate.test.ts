/**
 * x402 is the agent payment rail: POST /api/v1/builds with no credentials
 * answers 402; a settled USDC payment provisions a wallet-keyed account with
 * the purchased credits and an API key, then the request proceeds as that
 * account. Settlement happens BEFORE the handler (upfront flow), so money
 * never moves for a build we then refuse to start.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  createX402Gate,
  x402Config,
  x402RouteConfig,
  creditBuildAllowance,
  paymentFailureReason,
  PAYMENT_SIGNATURE_HEADER,
  // @ts-ignore — plain JS module
} from '../middleware/x402Gate.js';

const ENV = {
  X402_ENABLED: 'true',
  X402_PAY_TO: '0x19625D64f3F5F2E5A3B7c8D9e0F1a2B3c4D5E6A6',
  X402_NETWORK: 'eip155:8453',
  X402_PRICE_USD: '$1.00',
  X402_CREDITS_PER_PAYMENT: '500',
  CDP_API_KEY_ID: 'id',
  CDP_API_KEY_SECRET: 'secret',
};

describe('x402Config', () => {
  it('is off without the flag or a receiving wallet', () => {
    expect(x402Config({})).toBeNull();
    expect(x402Config({ ...ENV, X402_ENABLED: 'false' })).toBeNull();
    expect(x402Config({ ...ENV, X402_PAY_TO: '' })).toBeNull();
    expect(x402Config({ ...ENV, X402_PAY_TO: 'not-an-address' })).toBeNull();
  });

  it('reads price, network, credits and picks the CDP facilitator when keys exist', () => {
    const cfg = x402Config(ENV)!;
    expect(cfg).toMatchObject({
      payTo: ENV.X402_PAY_TO, network: 'eip155:8453', price: '$1.00', creditsPerPayment: 500, usesCdp: true,
    });
  });

  it('defaults to $1 for 200 credits while preserving explicit offers', () => {
    expect(x402Config({ ...ENV, X402_PRICE_USD: '', X402_CREDITS_PER_PAYMENT: '' }))
      .toMatchObject({ price: '$1.00', creditsPerPayment: 200 });
    expect(x402Config(ENV)?.creditsPerPayment).toBe(500);
  });

  it('falls back to the public testnet facilitator and Base Sepolia without CDP keys', () => {
    const cfg = x402Config({ ...ENV, CDP_API_KEY_ID: '', CDP_API_KEY_SECRET: '' })!;
    expect(cfg.usesCdp).toBe(false);
    expect(cfg.facilitatorUrl).toBe('https://x402.org/facilitator');
    expect(cfg.network).toBe('eip155:84532');
  });

  it('honours an explicit facilitator URL', () => {
    const cfg = x402Config({ ...ENV, CDP_API_KEY_ID: '', CDP_API_KEY_SECRET: '', X402_FACILITATOR_URL: 'https://facilitator.payai.network' })!;
    expect(cfg.facilitatorUrl).toBe('https://facilitator.payai.network');
    expect(cfg.network).toBe('eip155:8453');
  });
});

describe('x402RouteConfig', () => {
  it('advertises the configured credits and network in its discovery receipt', () => {
    const config = x402Config({ ...ENV, X402_CREDITS_PER_PAYMENT: '', X402_NETWORK: 'eip155:84532' })!;
    const route = x402RouteConfig(config, { baseUrl: 'https://codebase.design' })['POST /api/v1/builds'];
    expect(route.description).toContain('200 credits');
    expect(route.extensions.bazaar.info.output.example.x402).toMatchObject({
      creditsGranted: 200, creditsBalance: 200, network: 'eip155:84532',
    });
  });

  it('prices the build route with the upfront flow and declares discovery', () => {
    const routes = x402RouteConfig(x402Config(ENV)!, { baseUrl: 'https://codebase.design' });
    const route = routes['POST /api/v1/builds'];
    expect(route.accepts).toEqual([{
      scheme: 'exact', network: 'eip155:8453', payTo: ENV.X402_PAY_TO, price: '$1.00',
      maxTimeoutSeconds: 300, extra: { paymentFlow: 'upfront' },
    }]);
    expect(route.resource).toBe('https://codebase.design/api/v1/builds');
    expect(route.mimeType).toBe('application/json');
    expect(route.description).toMatch(/500 credits/);
    expect(Object.keys(route.extensions)).toEqual(expect.arrayContaining(['bazaar', 'payment-identifier']));
    expect(route.extensions.bazaar.info.input).toMatchObject({ type: 'http', bodyType: 'json', body: { prompt: expect.any(String) } });
    expect(route.extensions.bazaar.schema.properties.input.properties.body.properties.recipe).toMatchObject({ enum: ['payments', 'social', 'game', 'mint'] });
    expect(route.extensions['payment-identifier'].info).toEqual({ required: false });
  });
});

function fakeRes() {
  const res: any = {
    statusCode: 200, headers: {} as Record<string, string>, body: undefined as any,
    status(code: number) { res.statusCode = code; return res; },
    set(h: Record<string, string> | string, v?: string) {
      if (typeof h === 'string') res.headers[h.toLowerCase()] = v; else for (const [k, val] of Object.entries(h)) res.headers[k.toLowerCase()] = val;
      return res;
    },
    setHeader(k: string, v: string) { res.headers[k.toLowerCase()] = v; return res; },
    json(body: any) { res.body = body; return res; },
  };
  return res;
}
const fakeReq = (headers: Record<string, any> = {}, extra: any = {}) => ({
  headers, method: 'POST', path: '/api/v1/builds', originalUrl: '/api/v1/builds', protocol: 'https',
  get: (h: string) => (h.toLowerCase() === 'host' ? 'codebase.design' : undefined), ...extra,
});

const SETTLED = {
  type: 'payment-verified',
  paymentPayload: { x402Version: 2, accepted: {}, payload: {}, extensions: {} },
  paymentRequirements: { scheme: 'exact', network: 'eip155:8453', amount: '1000000' },
  beforeHandlerSettlement: {
    phase: 'before-handler', flow: 'upfront',
    result: { success: true, payer: '0xAbCdEf0000000000000000000000000000000001', transaction: '0xtxhash1', network: 'eip155:8453', amount: '1000000' },
  },
  cancellationDispatcher: { cancel: vi.fn() },
};

function harness(overrides: any = {}) {
  const requireApiKey = vi.fn((opts) => vi.fn((req, _res, next) => { req.userId = 'key-user'; req.apiKey = { scopes: opts.scopes }; next(); }));
  const claimed = new Set<string>();
  const store = {
    claim: vi.fn(async (id: string) => { if (claimed.has(id)) return false; claimed.add(id); return true; }),
    release: vi.fn(async (id: string) => { claimed.delete(id); }),
  };
  const provision = vi.fn(async ({ payer }: any) => ({
    userId: `x402:${payer.toLowerCase()}`,
    apiKey: { raw: 'cb_live_secret', prefix: 'cb_live_se', scopes: ['builds:read', 'builds:write'], environment: 'live' },
    creditsGranted: 500, creditsBalance: 500,
  }));
  const http = {
    process: vi.fn(async (req: any): Promise<any> => (req.headers[PAYMENT_SIGNATURE_HEADER] ? SETTLED : {
      type: 'payment-error',
      response: { status: 402, headers: { 'PAYMENT-REQUIRED': 'encoded-requirements' }, body: { x402Version: 2, accepts: [] } },
    })),
    settlementHeaders: vi.fn(() => ({ 'PAYMENT-RESPONSE': 'encoded-receipt' })),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const gate = createX402Gate({ config: x402Config(ENV), http, store, provision, requireApiKey, logger, ...overrides });
  return { gate, requireApiKey, store, provision, http, logger };
}

describe('x402 gate middleware', () => {
  it('leaves credentialed callers to the ordinary API-key check', async () => {
    const h = harness();
    const next = vi.fn();
    for (const headers of [{ 'x-api-key': 'cb_live_x' }, { authorization: 'Bearer tok' }]) {
      const req: any = fakeReq(headers);
      await h.gate({ scopes: ['builds:write'] })(req, fakeRes(), next);
      expect(req.userId).toBe('key-user');
    }
    expect(h.requireApiKey).toHaveBeenCalledWith({ scopes: ['builds:write'] });
    expect(h.http.process).not.toHaveBeenCalled();
    expect(next).toHaveBeenCalledTimes(2);
  });

  it('is the plain API-key check when x402 is off', async () => {
    const h = harness({ config: null });
    const req: any = fakeReq();
    const res = fakeRes();
    h.requireApiKey.mockReturnValue(vi.fn((_req, r) => r.status(401).json({ error: 'API key required' })));
    await h.gate({ scopes: ['builds:write'] })(req, res, vi.fn());
    expect(res.statusCode).toBe(401);
    expect(h.http.process).not.toHaveBeenCalled();
  });

  it('answers an unpaid request with the 402 challenge plus a readable offer', async () => {
    const h = harness();
    h.http.process.mockResolvedValueOnce({
      type: 'payment-error',
      response: { status: 402, headers: { 'PAYMENT-REQUIRED': 'encoded-requirements' }, body: { x402Version: 2, accepts: [] } },
    });
    const req: any = fakeReq();
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(402);
    expect(res.headers['payment-required']).toBe('encoded-requirements');
    expect(res.body).toMatchObject({
      x402Version: 2,
      error: 'payment_required',
      offer: { price: '$1.00', network: 'eip155:8453', credits: 500, apiKeyIssued: true },
    });
    expect(res.body.offer.docs).toMatch(/^https:\/\/codebase\.design\//);
  });

  it('answers a rejected payment with a readable reason and the offer it can retry', async () => {
    const h = harness();
    h.http.process.mockResolvedValueOnce({
      type: 'payment-error',
      failureCode: 'invalid_exact_evm_nonce_already_used',
      response: { status: 402, headers: { 'PAYMENT-REQUIRED': 'offer-with-error' }, body: {} },
    });
    const res = fakeRes();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, vi.fn());
    expect(res.statusCode).toBe(402);
    expect(res.headers['payment-required']).toBe('offer-with-error');
    expect(res.body).toMatchObject({ error: 'payment_failed', reason: 'authorization_reused', offer: { apiKeyIssued: true } });
    expect(h.http.process).toHaveBeenCalledTimes(1);
  });

  it('answers a failed settlement with payment_failed, restates the offer, and never echoes the revert', async () => {
    const h = harness();
    h.http.process.mockResolvedValueOnce({
      type: 'payment-error',
      failureCode: 'invalid_exact_evm_insufficient_balance',
      response: { status: 402, headers: { 'PAYMENT-RESPONSE': 'failed-receipt' }, body: {} },
    });
    const req: any = fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' });
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(h.provision).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(402);
    expect(res.body).toEqual({
      error: 'payment_failed',
      reason: 'insufficient_balance',
      message: expect.stringMatching(/does not hold enough USDC/),
      offer: expect.objectContaining({ price: '$1.00', apiKeyIssued: true }),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/revert|transferWithAuthorization|invalid_exact_evm/);
    // The offer comes from a second, payment-free pass over the same request.
    expect(h.http.process).toHaveBeenCalledTimes(2);
    expect(h.http.process.mock.calls[1][0].headers[PAYMENT_SIGNATURE_HEADER]).toBeUndefined();
    expect(req.headers[PAYMENT_SIGNATURE_HEADER]).toBe('sig');
    expect(res.headers['payment-required']).toBe('encoded-requirements');
    expect(res.headers['payment-response']).toBe('failed-receipt');
  });

  it('still answers payment_failed when the offer cannot be restated', async () => {
    const h = harness();
    h.http.process
      .mockResolvedValueOnce({ type: 'payment-error', failureCode: 'something_new', response: { status: 402, headers: {}, body: {} } })
      .mockRejectedValueOnce(new Error('down'));
    const res = fakeRes();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, vi.fn());
    expect(res.statusCode).toBe(402);
    expect(res.body).toMatchObject({ error: 'payment_failed', reason: 'payment_rejected' });
  });

  it('provisions the wallet account from a settled payment and runs the request as it', async () => {
    const h = harness();
    const req: any = fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' });
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, res, next);

    expect(h.provision).toHaveBeenCalledWith({
      payer: '0xabcdef0000000000000000000000000000000001', network: 'eip155:8453', transaction: '0xtxhash1', amount: '1000000', credits: 500,
    });
    expect(req.userId).toBe('x402:0xabcdef0000000000000000000000000000000001');
    expect(req.apiKey).toMatchObject({ scopes: ['builds:read', 'builds:write'], source: 'x402', prefix: 'cb_live_se' });
    expect(req.x402).toMatchObject({ payer: '0xabcdef0000000000000000000000000000000001', transaction: '0xtxhash1' });
    expect(res.headers['payment-response']).toBe('encoded-receipt');
    expect(next).toHaveBeenCalledTimes(1);

    // The handler's JSON answer carries the key and the receipt once.
    res.json({ sessionId: 's1', status: 'accepted' });
    expect(res.body).toEqual({
      sessionId: 's1', status: 'accepted',
      x402: { apiKey: 'cb_live_secret', creditsGranted: 500, creditsBalance: 500, payer: '0xabcdef0000000000000000000000000000000001', transaction: '0xtxhash1', network: 'eip155:8453' },
    });
  });

  it('refuses a payment it has already provisioned', async () => {
    const h = harness();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), fakeRes(), vi.fn());
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, next);
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ error: 'payment_already_used', transaction: '0xtxhash1' });
    expect(h.provision).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });

  it('never loses a settled payment: provisioning failure returns the receipt and releases the claim', async () => {
    const h = harness();
    h.provision.mockRejectedValueOnce(new Error('convex down'));
    const res = fakeRes();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, vi.fn());
    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ error: 'provisioning_failed', transaction: '0xtxhash1', payer: '0xabcdef0000000000000000000000000000000001' });
    expect(res.headers['payment-response']).toBe('encoded-receipt');
    expect(h.store.release).toHaveBeenCalledWith('eip155:8453:0xtxhash1');
    expect(h.logger.error).toHaveBeenCalled();
  });

  it('treats a verified-but-unsettled result as a payment failure, never as access', async () => {
    const h = harness();
    h.http.process.mockResolvedValueOnce({ ...SETTLED, beforeHandlerSettlement: undefined });
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, next);
    expect(res.statusCode).toBe(402);
    expect(res.body.error).toBe('payment_not_settled');
    expect(next).not.toHaveBeenCalled();
    expect(h.provision).not.toHaveBeenCalled();
  });

  it('answers 503 when the facilitator is unreachable instead of crashing the route', async () => {
    const h = harness();
    h.http.process.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = fakeRes();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, vi.fn());
    expect(res.statusCode).toBe(503);
    expect(res.body.error).toBe('payment_unavailable');
  });
});

// ── Top-up: a wallet account's key pays again on the same account ──────────

const WALLET = 'x402:0xabcdef0000000000000000000000000000000001';

function walletHarness(overrides: any = {}) {
  const requireApiKey = vi.fn((opts) => vi.fn((req, res, next) => {
    const key = req.headers['x-api-key'];
    if (key === 'wallet-key') { req.userId = WALLET; req.apiKey = { scopes: opts.scopes, prefix: 'cb_live_wa' }; return next(); }
    if (key === 'human-key') { req.userId = 'key-user'; req.apiKey = { scopes: opts.scopes }; return next(); }
    return res.status(401).json({ error: 'API key required' });
  }));
  const claimed = new Set<string>();
  const store = {
    claim: vi.fn(async (id: string) => { if (claimed.has(id)) return false; claimed.add(id); return true; }),
    release: vi.fn(async (id: string) => { claimed.delete(id); }),
  };
  const provision = vi.fn();
  const topUp = vi.fn(async () => ({ creditsGranted: 500, creditsBalance: 512 }));
  const buildAllowance = vi.fn(async (): Promise<any> => ({ allowed: false, code: 'insufficient-credits', creditsRemaining: 0 }));
  const http = {
    process: vi.fn(async (_req?: any): Promise<any> => ({
      type: 'payment-error',
      response: { status: 402, headers: { 'PAYMENT-REQUIRED': 'encoded-requirements' }, body: { x402Version: 2, accepts: [] } },
    })),
    settlementHeaders: vi.fn(() => ({ 'PAYMENT-RESPONSE': 'encoded-receipt' })),
  };
  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const gate = createX402Gate({ config: x402Config(ENV), http, store, provision, topUp, buildAllowance, requireApiKey, logger, ...overrides });
  return { gate, requireApiKey, store, provision, topUp, buildAllowance, http, logger };
}

describe('x402 top-up for an existing wallet account', () => {
  it('never consults the balance or the facilitator for a key that is not a wallet account', async () => {
    const h = walletHarness();
    const req: any = fakeReq({ 'x-api-key': 'human-key' });
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, fakeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(req.userId).toBe('key-user');
    expect(h.buildAllowance).not.toHaveBeenCalled();
    expect(h.http.process).not.toHaveBeenCalled();
  });

  it('passes a wallet account that still has credits straight to the handler', async () => {
    const h = walletHarness();
    h.buildAllowance.mockResolvedValueOnce({ allowed: true, creditsRemaining: 120 });
    const req: any = fakeReq({ 'x-api-key': 'wallet-key' });
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, fakeRes(), next);
    expect(h.buildAllowance).toHaveBeenCalledWith(WALLET, null);
    expect(next).toHaveBeenCalledTimes(1);
    expect(h.http.process).not.toHaveBeenCalled();
    expect(req.x402).toBeUndefined();
  });

  it('answers an out-of-credits wallet account with the 402 challenge (not 403) so it can pay on the same key', async () => {
    const h = walletHarness();
    const req: any = fakeReq({ 'x-api-key': 'wallet-key' });
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(402);
    expect(res.headers['payment-required']).toBe('encoded-requirements');
    expect(res.body).toMatchObject({
      x402Version: 2,
      error: 'payment_required',
      code: 'insufficient-credits',
      offer: { price: '$1.00', network: 'eip155:8453', credits: 500, apiKeyIssued: false, topUp: true },
    });
    expect(res.body.message).toMatch(/API key stays the same/);
    expect(h.provision).not.toHaveBeenCalled();
    expect(h.topUp).not.toHaveBeenCalled();
  });

  it('credits a settled payment to the existing account: no second account, no second key', async () => {
    const h = walletHarness();
    h.http.process.mockResolvedValueOnce(SETTLED);
    const req: any = fakeReq({ 'x-api-key': 'wallet-key', [PAYMENT_SIGNATURE_HEADER]: 'sig' });
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, res, next);

    expect(h.buildAllowance).not.toHaveBeenCalled();
    expect(h.provision).not.toHaveBeenCalled();
    expect(h.topUp).toHaveBeenCalledWith({
      userId: WALLET, payer: '0xabcdef0000000000000000000000000000000001', network: 'eip155:8453', transaction: '0xtxhash1', amount: '1000000', credits: 500,
    });
    expect(req.userId).toBe(WALLET);
    expect(req.apiKey).toMatchObject({ prefix: 'cb_live_wa' });
    expect(res.headers['payment-response']).toBe('encoded-receipt');
    expect(next).toHaveBeenCalledTimes(1);

    res.json({ sessionId: 's2', status: 'accepted' });
    expect(res.body).toEqual({
      sessionId: 's2', status: 'accepted',
      x402: { creditsGranted: 500, creditsBalance: 512, payer: '0xabcdef0000000000000000000000000000000001', transaction: '0xtxhash1', network: 'eip155:8453' },
    });
    expect(res.body.x402).not.toHaveProperty('apiKey');
  });

  it('refuses to credit the same transaction twice', async () => {
    const h = walletHarness();
    h.http.process.mockResolvedValue(SETTLED);
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ 'x-api-key': 'wallet-key', [PAYMENT_SIGNATURE_HEADER]: 'sig' }), fakeRes(), vi.fn());
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ 'x-api-key': 'wallet-key', [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, next);
    expect(res.statusCode).toBe(409);
    expect(res.body).toMatchObject({ error: 'payment_already_used', transaction: '0xtxhash1' });
    expect(h.topUp).toHaveBeenCalledTimes(1);
    expect(next).not.toHaveBeenCalled();
  });

  it('keeps the receipt and releases the claim when the top-up itself fails', async () => {
    const h = walletHarness();
    h.http.process.mockResolvedValueOnce(SETTLED);
    h.topUp.mockRejectedValueOnce(new Error('convex down'));
    const res = fakeRes();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ 'x-api-key': 'wallet-key', [PAYMENT_SIGNATURE_HEADER]: 'sig' }), res, vi.fn());
    expect(res.statusCode).toBe(500);
    expect(res.body).toMatchObject({ error: 'topup_failed', transaction: '0xtxhash1' });
    expect(res.headers['payment-response']).toBe('encoded-receipt');
    expect(h.store.release).toHaveBeenCalledWith('eip155:8453:0xtxhash1');
  });

  it('defers to the build gate when the balance cannot be read, instead of challenging blindly', async () => {
    const h = walletHarness();
    h.buildAllowance.mockRejectedValueOnce(new Error('convex down'));
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(fakeReq({ 'x-api-key': 'wallet-key' }), fakeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(h.http.process).not.toHaveBeenCalled();
    expect(h.logger.warn).toHaveBeenCalled();
  });

  it('is the plain key check for a wallet account when the top-up rail is not wired', async () => {
    const h = walletHarness({ topUp: null, buildAllowance: null });
    const req: any = fakeReq({ 'x-api-key': 'wallet-key' });
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, fakeRes(), next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(h.http.process).not.toHaveBeenCalled();
  });
});

// ── Same verdict as the build route: challenge whenever it would refuse for credits ──

describe('x402 top-up threshold follows the build allowance', () => {
  const challenge = async (verdict: any, body: any = {}) => {
    const h = walletHarness();
    h.buildAllowance.mockResolvedValueOnce(verdict);
    const req: any = fakeReq({ 'x-api-key': 'wallet-key' }, { body });
    const res = fakeRes();
    const next = vi.fn();
    await h.gate({ scopes: ['builds:write'] })(req, res, next);
    return { h, res, next };
  };

  it('challenges at a zero balance', async () => {
    const { res, next } = await challenge({ allowed: false, code: 'insufficient-credits', creditsRemaining: 0 });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(402);
    expect(res.headers['payment-required']).toBe('encoded-requirements');
    expect(res.body).toMatchObject({ code: 'insufficient-credits', creditsRemaining: 0, offer: { topUp: true } });
  });

  it('challenges a positive balance below the minimum of the model the request names', async () => {
    const { h, res, next } = await challenge(
      { allowed: false, code: 'insufficient-credits', creditsRemaining: 40, reason: 'A build with this model needs about 563 credits and you have 40.' },
      { prompt: 'x', model: 'claude-opus-test' },
    );
    expect(h.buildAllowance).toHaveBeenCalledWith(WALLET, 'claude-opus-test');
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(402);
    expect(res.body).toMatchObject({ code: 'insufficient-credits', creditsRemaining: 40, offer: { topUp: true, apiKeyIssued: false } });
  });

  it('challenges a balance that running builds have already claimed', async () => {
    // credits.checkBuildAllowed subtracts in-flight holds before comparing; 600 held of 600.
    const { res, next } = await challenge({ allowed: false, code: 'insufficient-credits', creditsRemaining: 0 });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(402);
    expect(res.headers['payment-required']).toBe('encoded-requirements');
  });

  it('leaves refusals that money cannot fix to the build route', async () => {
    for (const verdict of [{ allowed: false, code: 'concurrent-builds' }, { allowed: false, code: 'billing_paused' }, { allowed: true }]) {
      const { h, next } = await challenge(verdict);
      expect(next).toHaveBeenCalledTimes(1);
      expect(h.http.process).not.toHaveBeenCalled();
    }
  });

  it('asks the credit service for the requested model, else the default model', async () => {
    const checkBuildAllowed = vi.fn(async () => ({ allowed: true }));
    const allowance = creditBuildAllowance({ checkBuildAllowed, defaultModel: async () => 'default-model' });
    await allowance('x402:0xabc', 'gpt-x');
    await allowance('x402:0xabc', null);
    expect(checkBuildAllowed.mock.calls).toEqual([['x402:0xabc', 'gpt-x'], ['x402:0xabc', 'default-model']]);
  });
});

describe('x402 top-up offer for a refusal inside the build route', () => {
  it('writes the 402 offer for a wallet account, merging the route detail', async () => {
    const h = walletHarness();
    const req: any = fakeReq({ 'x-api-key': 'wallet-key', [PAYMENT_SIGNATURE_HEADER]: 'already-spent' }, { userId: WALLET });
    const res = fakeRes();
    expect(await h.gate.topUpChallenge(req, res, { creditsRemaining: 12 })).toBe(true);
    expect(res.statusCode).toBe(402);
    expect(res.headers['payment-required']).toBe('encoded-requirements');
    expect(res.body).toMatchObject({ code: 'insufficient-credits', creditsRemaining: 12, offer: { topUp: true } });
    // The spent payment header is never handed back to the facilitator.
    expect(h.http.process.mock.calls[0][0].headers[PAYMENT_SIGNATURE_HEADER]).toBeUndefined();
  });

  it('declines for a normal account, when x402 is off, or when the offer cannot be built', async () => {
    const h = walletHarness();
    expect(await h.gate.topUpChallenge(fakeReq({}, { userId: 'key-user' }), fakeRes())).toBe(false);
    expect(await walletHarness({ config: null }).gate.topUpChallenge(fakeReq({}, { userId: WALLET }), fakeRes())).toBe(false);
    h.http.process.mockRejectedValueOnce(new Error('down'));
    expect(await h.gate.topUpChallenge(fakeReq({}, { userId: WALLET }), fakeRes())).toBe(false);
    expect(h.http.process).toHaveBeenCalledTimes(1);
  });
});

describe('paymentFailureReason', () => {
  it('maps facilitator codes to short reasons with readable messages', () => {
    const cases: Array<[string | undefined, string]> = [
      ['invalid_exact_evm_insufficient_balance', 'insufficient_balance'],
      ['insufficient_funds', 'insufficient_balance'],
      ['invalid_exact_evm_nonce_already_used', 'authorization_reused'],
      ['invalid_exact_evm_payload_authorization_valid_before', 'authorization_expired'],
      ['invalid_exact_evm_payload_authorization_valid_after', 'authorization_not_yet_valid'],
      ['invalid_exact_evm_signature', 'invalid_signature'],
      ['invalid_exact_evm_payload_authorization_value_mismatch', 'wrong_amount'],
      ['invalid_exact_evm_recipient_mismatch', 'wrong_recipient'],
      ['invalid_exact_evm_network_mismatch', 'unsupported_payment'],
      ['invalid_exact_evm_transaction_simulation_failed', 'settlement_failed'],
      [undefined, 'payment_rejected'],
    ];
    for (const [code, reason] of cases) {
      const out = paymentFailureReason(code);
      expect(out.reason, String(code)).toBe(reason);
      expect(out.message).toMatch(/^[A-Z].*\.$/);
    }
  });
});
