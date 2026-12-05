import { describe, expect, it, vi } from 'vitest';
import http from 'node:http';
import express from 'express';

/**
 * Regression guard for the Stripe webhook raw-body fix.
 *
 * The bug: app.js mounts a global `express.json()` before the billing router.
 * Because express.raw() short-circuits once another parser has set req._body,
 * the webhook route received a re-serialized object and EVERY signature check
 * failed — customers paid but were never provisioned. The old billingWebhook
 * test mounted the router alone (no global json), so it never exercised the
 * real middleware stack and the bug slipped through.
 *
 * This test imports the REAL app.js and inserts the same kind of broad JSON
 * router that production mounts before billing. The app-level parser must
 * capture the raw bytes early enough that the eager router cannot replace the
 * Buffer with an object.
 */

const mocks = vi.hoisted(() => ({
  constructWebhookEvent: vi.fn(),
  handleWebhookEvent: vi.fn(),
}));

vi.mock('../services/stripeService.js', () => ({
  createCheckoutSession: vi.fn(),
  createSubscriptionIntent: vi.fn(),
  createPortalSession: vi.fn(),
  createTopupSession: vi.fn(),
  constructWebhookEvent: mocks.constructWebhookEvent,
  handleWebhookEvent: mocks.handleWebhookEvent,
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuth: (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (_req: any, _res: any, next: any) => next(),
  ownsProject: () => (_req: any, _res: any, next: any) => next(),
  // Pre-auth rate-limit identity (middleware/requestIdentity.js).
  verifyJWT: () => null,
  getSessionExternalId: async () => null,
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
}));

describe('Stripe webhook raw body (regression)', () => {
  it('preserves raw bytes for both direct and externally prefixed webhook paths', async () => {
    const { default: app } = await import('../app.js');
    const { default: billingRouter } = await import('../routes/billing.js');

    const eagerJsonRouter = express.Router();
    eagerJsonRouter.use(express.json());
    app.use(eagerJsonRouter); // mirrors broad parsers in earlier route modules
    app.use(billingRouter);
    app.use('/api', billingRouter);

    mocks.constructWebhookEvent.mockReturnValue({ id: 'evt_1', type: 'invoice.payment_succeeded' });
    mocks.handleWebhookEvent.mockResolvedValue({ handled: true, action: 'ok' });

    const payload = JSON.stringify({ id: 'evt_1', type: 'invoice.payment_succeeded', nonce: 'abc' });

    for (const path of ['/billing/webhook', '/api/billing/webhook']) {
      await new Promise<void>((resolve, reject) => {
        const server = app.listen(0, '127.0.0.1', () => {
          const addr = server.address() as any;
          const req = http.request(
            {
              host: '127.0.0.1',
              port: addr.port,
              path,
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'stripe-signature': 't=1,v1=deadbeef',
                'Content-Length': Buffer.byteLength(payload).toString(),
              },
            },
            (res) => {
              res.on('data', () => {});
              res.on('end', () => { server.close(); resolve(); });
            },
          );
          req.on('error', (err) => { server.close(); reject(err); });
          req.write(payload);
          req.end();
        });
      });
    }

    // The core assertion: the handler got the RAW bytes, not a parsed object.
    expect(mocks.constructWebhookEvent).toHaveBeenCalledTimes(2);
    for (const [receivedBody] of mocks.constructWebhookEvent.mock.calls) {
      expect(Buffer.isBuffer(receivedBody)).toBe(true);
      expect(receivedBody.toString('utf8')).toBe(payload);
    }
  });
});
