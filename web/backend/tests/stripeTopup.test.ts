import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
// @ts-ignore -- JS module without type declarations
import { __testUtils } from '../routes/auth.js';

// Route-level test for the top-up endpoints. The webhook GRANT path
// (handleWebhookEvent → addCredits) can't be unit-tested here because
// stripeService loads convex via a dynamically-computed import that vitest
// can't intercept — same reason billingWebhook.test.ts mocks the handler. This
// covers the route security: identity comes from the verified browser session
// (never the body), validation, and error mapping.
const mocks = vi.hoisted(() => ({
  createCheckoutSession: vi.fn(),
  createTopupCheckout: vi.fn(),
  listCreditPacks: vi.fn(),
}));

vi.mock('../services/stripeService.js', () => ({
  createCheckoutSession: mocks.createCheckoutSession,
  createSubscriptionIntent: vi.fn(),
  createPortalSession: vi.fn(),
  constructWebhookEvent: vi.fn(),
  handleWebhookEvent: vi.fn(),
  createTopupCheckout: mocks.createTopupCheckout,
  listCreditPacks: mocks.listCreditPacks,
}));
vi.mock('../middleware/rateLimit.js', () => ({ rateLimit: () => (_req: any, _res: any, next: any) => next() }));
// Stub only requireAuth (the subscription routes) and keep the real
// requireAuthOrSession, so the top-up tests actually exercise the wallet-cookie
// path rather than asserting against a stub that would pass either way.
vi.mock('../routes/oauth.js', async (importActual) => {
  const actual = await importActual<Record<string, any>>();
  const stubIdentity = (req: any, _res: any, next: any) => { req.auth = { sub: 'user_a', scopes: ['credits'] }; next(); };
  return {
    ...actual,
    // Real requireScope stays active, so the stubbed identity must carry the
    // 'credits' scope the billing routes now demand (launch T0.8).
    requireAuth: stubIdentity,
    // Browser-facing billing routes accept the session cookie (product audit
    // B1). Requests that carry a cookie exercise the real middleware; the
    // rest get the stub identity the checkout/portal cases rely on.
    requireAuthOrSession: (req: any, res: any, next: any) => (
      req.headers.cookie ? actual.requireAuthOrSession(req, res, next) : stubIdentity(req, res, next)
    ),
  };
});
vi.mock('../lib/convexClient.js', () => ({ convexQuery: vi.fn() }));

import router from '../routes/billing.js';

function req(method: string, path: string, body?: any, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const app = express();
    app.use(express.json());
    app.use(router);
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      const payload = body ? JSON.stringify(body) : '';
      const r = http.request({
        host: '127.0.0.1', port: addr.port, path, method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload).toString(),
          ...headers,
        },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: any = text; try { parsed = JSON.parse(text); } catch { /* text */ }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      });
      r.on('error', (e) => { server.close(); reject(e); });
      if (payload) r.write(payload);
      r.end();
    });
  });
}

beforeAll(() => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-wallet-secret-1234567890';
});

beforeEach(() => {
  mocks.createCheckoutSession.mockReset();
  mocks.createTopupCheckout.mockReset();
  mocks.listCreditPacks.mockReset();
});

function walletCookie(userId = 'wallet-user-1') {
  const token = __testUtils.createSessionToken(userId, '0xabc');
  return { Cookie: `codebase-session=${token}` };
}

describe('subscription checkout route', () => {
  it('uses the JWT identity and defaults to monthly billing', async () => {
    mocks.createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe/sub', sessionId: 'cs_sub' });

    const res = await req('POST', '/billing/checkout', {
      planId: 'starter',
      email: 'buyer@example.com',
      userId: 'attacker',
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe/sub' });
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith(
      'user_a',
      'buyer@example.com',
      'starter',
      'monthly',
    );
  });

  it('rejects unknown plans and billing cycles before Stripe', async () => {
    expect((await req('POST', '/billing/checkout', { planId: 'enterprise' })).status).toBe(400);
    expect((await req('POST', '/billing/checkout', {
      planId: 'starter',
      billingCycle: 'weekly',
    })).status).toBe(400);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('maps an existing subscription to a safe 409 response', async () => {
    const error = Object.assign(new Error('internal Stripe details'), {
      code: 'active_subscription_exists',
    });
    mocks.createCheckoutSession.mockRejectedValue(error);

    const res = await req('POST', '/billing/checkout', {
      planId: 'builder',
      billingCycle: 'annual',
    });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: 'active_subscription_exists',
      message: 'You already have a subscription. Manage or change it from Settings.',
    });
    expect(JSON.stringify(res.body)).not.toContain('internal Stripe details');
  });
});

describe('credit top-up routes', () => {
  it('GET /billing/packs returns the available packs', async () => {
    mocks.listCreditPacks.mockReturnValue([{ id: 'small', credits: 5000, label: '5,000 credits' }]);
    const res = await req('GET', '/billing/packs');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ packs: [{ id: 'small', credits: 5000, label: '5,000 credits' }] });
  });

  it('POST /billing/topup requires a packId', async () => {
    const res = await req('POST', '/billing/topup', {}, walletCookie());
    expect(res.status).toBe(400);
    expect(mocks.createTopupCheckout).not.toHaveBeenCalled();
  });

  it('POST /billing/topup accepts a wallet session cookie and ignores body.userId', async () => {
    mocks.createTopupCheckout.mockResolvedValue({ url: 'https://checkout.stripe/x', sessionId: 'cs_1' });
    const res = await req('POST', '/billing/topup', { packId: 'small', email: 'a@b.com', userId: 'attacker' }, walletCookie());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ url: 'https://checkout.stripe/x' });
    expect(mocks.createTopupCheckout).toHaveBeenCalledWith('wallet-user-1', 'a@b.com', 'small');
  });

  it('POST /billing/topup maps an unknown pack to 400 (not 500)', async () => {
    mocks.createTopupCheckout.mockRejectedValue(new Error('Unknown or unconfigured credit pack: nope'));
    const res = await req('POST', '/billing/topup', { packId: 'nope' }, walletCookie());
    expect(res.status).toBe(400);
  });

  it('POST /billing/topup maps an unexpected failure to 500', async () => {
    mocks.createTopupCheckout.mockRejectedValue(new Error('stripe down'));
    const res = await req('POST', '/billing/topup', { packId: 'small' }, walletCookie());
    expect(res.status).toBe(500);
  });
});

describe('POST /billing/checkout — Teams plan availability', () => {
  beforeEach(() => {
    mocks.createCheckoutSession.mockReset();
    mocks.createCheckoutSession.mockResolvedValue({ url: 'https://checkout.stripe.test/s' });
    delete process.env.TEAMS_PLAN_ENABLED;
  });

  it('refuses a Teams checkout while team features do not exist', async () => {
    const res = await req('POST', '/billing/checkout', { planId: 'teams' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/team plans aren't available yet/i);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('allows Teams once the plan is switched on', async () => {
    process.env.TEAMS_PLAN_ENABLED = 'true';
    const res = await req('POST', '/billing/checkout', { planId: 'teams' });
    expect(res.status).toBe(200);
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith('user_a', undefined, 'teams', 'monthly');
    delete process.env.TEAMS_PLAN_ENABLED;
  });

  it('still sells the individual plans', async () => {
    const res = await req('POST', '/billing/checkout', { planId: 'pro' });
    expect(res.status).toBe(200);
  });
});
