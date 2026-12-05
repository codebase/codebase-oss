import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mocks = vi.hoisted(() => ({
  constructWebhookEvent: vi.fn(),
  handleWebhookEvent: vi.fn(),
  captureError: vi.fn(),
  sendOpsAlert: vi.fn().mockResolvedValue({ sent: true }),
}));

vi.mock('../lib/sentry.js', () => ({
  captureError: mocks.captureError,
  captureMessage: vi.fn(),
}));
vi.mock('../services/discordAlerts.js', () => ({
  sendOpsAlert: mocks.sendOpsAlert,
}));

vi.mock('../services/stripeService.js', () => ({
  createCheckoutSession: vi.fn(),
  createSubscriptionIntent: vi.fn(),
  createPortalSession: vi.fn(),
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
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
}));

import router from '../routes/billing.js';

function mkApp() {
  const app = express();
  app.use(router);
  return app;
}

function postWebhook(
  app: express.Express,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify({ id: 'evt_123', type: 'invoice.payment_succeeded' });
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      const req = http.request({
        host: '127.0.0.1',
        port: addr.port,
        path: '/billing/webhook',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(payload).toString(),
          ...headers,
        },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          server.close();
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: any = text;
          try { parsed = JSON.parse(text); } catch { /* leave as text */ }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
      req.write(payload);
      req.end();
    });
  });
}

beforeEach(() => {
  mocks.constructWebhookEvent.mockReset();
  mocks.handleWebhookEvent.mockReset();
});

describe('POST /billing/webhook', () => {
  it('rejects missing Stripe signatures before constructing the event', async () => {
    const res = await postWebhook(mkApp());

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Missing Stripe-Signature header' });
    expect(mocks.constructWebhookEvent).not.toHaveBeenCalled();
  });

  it('rejects invalid Stripe signatures', async () => {
    mocks.constructWebhookEvent.mockRejectedValue(new Error('bad signature'));

    const res = await postWebhook(mkApp(), { 'Stripe-Signature': 'bad' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid signature' });
    expect(mocks.handleWebhookEvent).not.toHaveBeenCalled();
  });

  it('acknowledges handled webhook events', async () => {
    mocks.constructWebhookEvent.mockResolvedValue({
      id: 'evt_123',
      type: 'invoice.payment_succeeded',
      data: { object: {} },
    });
    mocks.handleWebhookEvent.mockResolvedValue({
      handled: true,
      action: 'payment_succeeded:active',
      eventId: 'evt_123',
    });

    const res = await postWebhook(mkApp(), { 'Stripe-Signature': 'valid' });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      received: true,
      handled: true,
      action: 'payment_succeeded:active',
    });
  });

  it('returns 500 when the handler fails so Stripe can retry', async () => {
    mocks.constructWebhookEvent.mockResolvedValue({
      id: 'evt_123',
      type: 'invoice.payment_succeeded',
      data: { object: {} },
    });
    mocks.handleWebhookEvent.mockRejectedValue(new Error('convex unavailable'));

    const res = await postWebhook(mkApp(), { 'Stripe-Signature': 'valid' });

    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({
      received: false,
      error: 'handler_failed',
      correlationId: expect.any(String),
    });
    expect(JSON.stringify(res.body)).not.toContain('convex unavailable');
  });

  it('pages on a handler failure — money events must not fail silently (T1.6)', async () => {
    mocks.captureError.mockClear();
    mocks.sendOpsAlert.mockClear();
    mocks.constructWebhookEvent.mockResolvedValue({ id: 'evt_9', type: 'checkout.session.completed', data: { object: {} } });
    mocks.handleWebhookEvent.mockRejectedValue(new Error('convex unavailable'));

    const res = await postWebhook(mkApp(), { 'Stripe-Signature': 'valid' });

    expect(mocks.captureError).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({
      surface: 'stripe_webhook', event_type: 'checkout.session.completed', event_id: 'evt_9',
    }));
    expect(mocks.sendOpsAlert).toHaveBeenCalledWith(expect.objectContaining({
      code: 'stripe-webhook-failed',
      severity: 'critical',
      fields: expect.arrayContaining([expect.objectContaining({ value: expect.stringContaining((res.body as any).correlationId) })]),
    }));
  });
});
