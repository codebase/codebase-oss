/**
 * Cost estimate route — unit tests (Q-10).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';
import http from 'node:http';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (_req: any, _res: any, next: any) => next(),
  verifyJWT: vi.fn(),
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

// The source files build the Convex API module path as a computed string
// (['..', '..', 'convex', '_generated', 'api.js'].join('/')) so vi.mock() cannot
// intercept it via a static specifier. In Vite's test runner the computed path
// resolves to the Vite-root-relative '/convex/_generated/api.js', so we mock
// that path instead. The mock returns plain objects with the functionName symbol
// so that the convexQuery mock implementations can key on them.
vi.mock('/convex/_generated/api.js', () => {
  const FN = Symbol.for('functionName');
  return {
    api: {
      modelPricing: {
        get:  { [FN]: 'modelPricing:get'  },
        list: { [FN]: 'modelPricing:list' },
      },
      rateLimits: {
        check: { [FN]: 'rateLimits:check' },
      },
    },
  };
});

import router from '../routes/costEstimate.js';
import v1BillingRouter from '../routes/v1/billing.js';

function mkApp() {
  const app = express();
  app.use(express.json());
  app.use(router);
  return app;
}

function send(app: express.Express, path: string, body: unknown): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as any;
      const data = JSON.stringify(body);
      const req = http.request({
        host: '127.0.0.1', port: addr.port, path, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data).toString() },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          server.close();
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: any = text;
          try { parsed = JSON.parse(text); } catch { /* leave as string */ }
          resolve({ status: res.statusCode ?? 0, body: parsed });
        });
      });
      req.on('error', (err) => { server.close(); reject(err); });
      req.write(data);
      req.end();
    });
  });
}

beforeEach(() => {
  mocks.convexQuery.mockReset();
});

describe('POST /api/cost-estimate', () => {
  it('returns a full estimate shape when the model exists', async () => {
    const FN = Symbol.for('functionName');
    mocks.convexQuery.mockImplementation(async (fn: any) => {
      const name = fn?.[FN] ?? fn;
      if (name === 'modelPricing:get') return { inputCostPerMtok: 0.10, outputCostPerMtok: 0.40, isFree: false, modelId: 'm-cheap' };
      if (name === 'modelPricing:list') return [];
      return null;
    });
    const res = await send(mkApp(), '/api/cost-estimate', {
      prompt: 'add a dashboard', model: 'm-cheap',
    });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      model: 'm-cheap',
      complexity: expect.any(String),
      estimatedTurns: { low: expect.any(Number), mid: expect.any(Number), high: expect.any(Number) },
      estimatedCredits: { low: expect.any(Number), mid: expect.any(Number), high: expect.any(Number) },
    });
  });

  it('suggests a cheaper model when the selected one is more expensive', async () => {
    const FN = Symbol.for('functionName');
    mocks.convexQuery.mockImplementation(async (fn: any) => {
      const name = fn?.[FN] ?? fn;
      if (name === 'modelPricing:get') {
        return { modelId: 'm-expensive', inputCostPerMtok: 5.0, outputCostPerMtok: 25.0, isFree: false };
      }
      if (name === 'modelPricing:list') {
        return [
          { modelId: 'm-expensive', inputCostPerMtok: 5.0, outputCostPerMtok: 25.0, isFree: false },
          { modelId: 'm-cheap',     inputCostPerMtok: 0.10, outputCostPerMtok: 0.40, isFree: false },
          { modelId: 'm-free',      inputCostPerMtok: 0,   outputCostPerMtok: 0,   isFree: true  },
        ];
      }
      return null;
    });
    const res = await send(mkApp(), '/api/cost-estimate', {
      prompt: 'add a dashboard', model: 'm-expensive',
    });
    expect(res.status).toBe(200);
    expect(res.body.cheaperAlternative).toBeTruthy();
    expect(res.body.cheaperAlternative.model).toBe('m-cheap');
    expect(res.body.cheaperAlternative.savingsCredits).toBeGreaterThan(0);
  });

  it('omits cheaperAlternative when the selected model is already cheapest', async () => {
    const FN = Symbol.for('functionName');
    mocks.convexQuery.mockImplementation(async (fn: any) => {
      const name = fn?.[FN] ?? fn;
      if (name === 'modelPricing:get') {
        return { modelId: 'm-cheap', inputCostPerMtok: 0.10, outputCostPerMtok: 0.40, isFree: false };
      }
      if (name === 'modelPricing:list') {
        return [
          { modelId: 'm-cheap',     inputCostPerMtok: 0.10, outputCostPerMtok: 0.40, isFree: false },
          { modelId: 'm-expensive', inputCostPerMtok: 5.0, outputCostPerMtok: 25.0, isFree: false },
        ];
      }
      return null;
    });
    const res = await send(mkApp(), '/api/cost-estimate', {
      prompt: 'add a dashboard', model: 'm-cheap',
    });
    expect(res.status).toBe(200);
    expect(res.body.cheaperAlternative).toBeNull();
  });

  it('404s when the model is not in the pricing table', async () => {
    mocks.convexQuery.mockResolvedValue(null);
    const res = await send(mkApp(), '/api/cost-estimate', {
      prompt: 'x', model: 'nonexistent-model',
    });
    expect(res.status).toBe(404);
  });

  it('400s missing prompt', async () => {
    const res = await send(mkApp(), '/api/cost-estimate', { model: 'm' });
    expect(res.status).toBe(400);
  });

  it('400s missing model', async () => {
    const res = await send(mkApp(), '/api/cost-estimate', { prompt: 'x' });
    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/cost-estimate', () => {
  it('uses the pricing-backed estimator for signed-in workspace sessions', async () => {
    const FN = Symbol.for('functionName');
    mocks.convexQuery.mockImplementation(async (fn: any) => {
      const name = fn?.[FN] ?? fn;
      if (name === 'modelPricing:get') return { inputCostPerMtok: 0.10, outputCostPerMtok: 0.40, isFree: false, modelId: 'm-cheap' };
      if (name === 'modelPricing:list') return [];
      return null;
    });
    const res = await send(mkApp().use(v1BillingRouter), '/api/v1/cost-estimate', {
      prompt: 'build a dashboard with charts',
      model: 'm-cheap',
      conversationHistory: [{ content: 'prior context' }],
      projectFileCount: 4,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      model: 'm-cheap',
      estimatedCredits: { mid: expect.any(Number), high: expect.any(Number) },
      estimatedTime: { high: expect.any(Number) },
      cheaperAlternative: null,
    });
  });
});
