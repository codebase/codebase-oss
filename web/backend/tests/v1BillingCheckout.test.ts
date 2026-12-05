/**
 * API-key billing actions that move money need billing:write, and checkout
 * validates the plan and cycle exactly like the browser route, answering with
 * fixed messages rather than internal error text.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  createCheckoutSession: vi.fn(),
  createPortalSession: vi.fn(),
  convexQuery: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const granted: string[] = String(req.headers['x-scopes'] || '').split(',').filter(Boolean);
    const missing = (opts.scopes || []).filter((s) => !granted.includes(s) && !granted.includes('admin:*'));
    if (missing.length) return res.status(403).json({ error: `Missing required scope: ${missing[0]}` });
    req.userId = 'api-user';
    req.apiKey = { scopes: granted };
    return next();
  },
}));
vi.mock('../routes/oauth.js', () => ({
  requireAuthOrSession: (_req: any, _res: any, next: any) => next(),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...a: any[]) => mocks.convexQuery(...a),
  convexMutation: vi.fn(),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
vi.mock('../services/stripeService.js', () => ({
  createPortalSession: (...a: any[]) => mocks.createPortalSession(...a),
  createCheckoutSession: (...a: any[]) => mocks.createCheckoutSession(...a),
}));
const generatedApi = {
  api: { modelPricing: {} },
  internal: { users: { getByExternalIdInternal: 'users.getByExternalIdInternal' } },
};
vi.mock('../../convex/_generated/api.js', () => generatedApi);
vi.mock('/convex/_generated/api.js', () => generatedApi);

import billingRoutes from '../routes/v1/billing.js';

let server: http.Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(billingRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  delete process.env.TEAMS_PLAN_ENABLED;
  mocks.createCheckoutSession.mockReset().mockResolvedValue({ url: 'https://checkout.stripe.com/x' });
  mocks.createPortalSession.mockReset().mockResolvedValue({ url: 'https://billing.stripe.com/x' });
  mocks.convexQuery.mockReset().mockResolvedValue({ stripeCustomerId: 'cus_1' });
});

async function post(path: string, body: unknown, scopes = 'billing:write') {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-scopes': scopes },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

describe('v1 billing write actions', () => {
  it.each(['/api/v1/billing/portal', '/api/v1/billing/checkout'])('%s refuses a billing:read key', async (path) => {
    const res = await post(path, { planId: 'pro' }, 'billing:read');
    expect(res.status).toBe(403);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
    expect(mocks.createPortalSession).not.toHaveBeenCalled();
  });

  it('opens checkout for a billing:write key with a valid plan', async () => {
    const res = await post('/api/v1/billing/checkout', { planId: 'pro', billingCycle: 'annual' });
    expect(res.status).toBe(200);
    expect(mocks.createCheckoutSession).toHaveBeenCalledWith('api-user', null, 'pro', 'annual');
  });

  it.each([
    [{ planId: 'free' }, 'Free plan does not require checkout'],
    [{ planId: 'enterprise-ultra' }, 'Unknown plan'],
    [{ planId: 'pro', billingCycle: 'weekly' }, 'Unknown billing cycle'],
    [{ planId: 'teams' }, "Team plans aren't available yet. Contact us and we'll set one up with you."],
  ])('rejects %j like the browser route', async (body, message) => {
    const res = await post('/api/v1/billing/checkout', body);
    expect(res.status).toBe(400);
    expect(res.body.error).toBe(message);
    expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('never echoes internal Stripe or configuration errors', async () => {
    mocks.createCheckoutSession.mockRejectedValue(new Error('STRIPE_PRICE_PRO_MONTHLY is not configured'));
    const res = await post('/api/v1/billing/checkout', { planId: 'pro' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/STRIPE_/);
  });
});
