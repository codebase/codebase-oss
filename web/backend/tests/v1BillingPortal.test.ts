import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Router } from 'express';

const mockConvexQuery = vi.fn();
const mockCreatePortalSession = vi.fn();

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, _res: any, next: any) => {
    req.userId = 'api-user';
    req.apiKey = { scopes: ['billing:read'] };
    next();
  },
}));

vi.mock('../routes/oauth.js', () => ({
  requireAuthOrSession: (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../services/stripeService.js', () => ({
  createPortalSession: (...args: any[]) => mockCreatePortalSession(...args),
  createCheckoutSession: vi.fn(),
}));

const generatedApi = {
  api: { modelPricing: {} },
  internal: { users: { getByExternalIdInternal: 'users.getByExternalIdInternal' } },
};
vi.mock('../../convex/_generated/api.js', () => generatedApi);
vi.mock('/convex/_generated/api.js', () => generatedApi);

import billingRoutes from '../routes/v1/billing.js';

function makeResponse() {
  return {
    statusCode: 200,
    body: null as unknown,
    status(code: number) { this.statusCode = code; return this; },
    json(data: unknown) { this.body = data; return this; },
  };
}

async function postPortal() {
  const layer = (billingRoutes as unknown as Router).stack.find((entry: any) =>
    entry.route?.path === '/api/v1/billing/portal' && entry.route.methods?.post,
  );
  if (!layer) throw new Error('portal route not found');
  const handlers = (layer as any).route.stack.map((entry: any) => entry.handle);
  const req: any = { headers: {}, body: {}, params: {} };
  const res = makeResponse();
  for (const handler of handlers) {
    let advanced = false;
    await handler(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}

describe('POST /api/v1/billing/portal', () => {
  beforeEach(() => {
    mockConvexQuery.mockReset();
    mockCreatePortalSession.mockReset();
  });

  it('opens the portal for the Stripe customer bound to the API user, not the user id', async () => {
    mockConvexQuery.mockResolvedValue({ stripeCustomerId: 'cus_123' });
    mockCreatePortalSession.mockResolvedValue({ url: 'https://billing.stripe.com/session/abc' });

    const res = await postPortal();

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ url: 'https://billing.stripe.com/session/abc' });
    expect(mockConvexQuery).toHaveBeenCalledWith('users.getByExternalIdInternal', { externalId: 'api-user' });
    expect(mockCreatePortalSession).toHaveBeenCalledWith('cus_123');
  });

  it('explains when the user has never subscribed instead of erroring at Stripe', async () => {
    mockConvexQuery.mockResolvedValue({ stripeCustomerId: undefined });

    const res = await postPortal();

    expect(res.statusCode).toBe(400);
    expect((res.body as any).error).toMatch(/No billing account/);
    expect(mockCreatePortalSession).not.toHaveBeenCalled();
  });
});
