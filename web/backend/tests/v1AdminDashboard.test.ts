import { describe, it, expect, beforeEach, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mockConvexQuery = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: unknown[]) => mockConvexQuery(...args),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    if (req.headers['x-api-key'] !== 'good-key') {
      return res.status(403).json({ error: 'forbidden' });
    }
    next();
  },
}));

vi.mock('../../convex/_generated/api.js', () => ({
  internal: {
    usageLog: {
      successRate: 'internal.usageLog.successRate',
      getPlatformStats: 'internal.usageLog.getPlatformStats',
      routingMetrics: 'internal.usageLog.routingMetrics',
    },
  },
}));

import v1AdminRoutes from '../routes/v1/admin.js';

function mkApp() {
  const app = express();
  app.use(v1AdminRoutes);
  return app;
}

function rawGet(
  app: express.Express,
  urlPath: string,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      const req = http.get(
        { host: '127.0.0.1', port: addr.port, path: urlPath, headers },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            server.close();
            const text = Buffer.concat(chunks).toString('utf8');
            let body: any = text;
            try { body = JSON.parse(text); } catch { /* keep text */ }
            resolve({ status: res.statusCode ?? 0, body });
          });
        },
      );
      req.on('error', (err) => {
        server.close();
        reject(err);
      });
    });
  });
}

describe('GET /api/v1/admin/dashboard', () => {
  beforeEach(() => {
    mockConvexQuery.mockReset();
  });

  it('uses internal usageLog refs for dashboard aggregates', async () => {
    mockConvexQuery
      .mockResolvedValueOnce({ total: 3, rate: 1 })
      .mockResolvedValueOnce({
        totalTokens: 123,
        totalCostMicrodollars: 456,
        totalCredits: 7,
        buildCount: 8,
      })
      .mockResolvedValueOnce({
        routerAttempts: 3,
        routerAvailability: 1,
      });

    const res = await rawGet(mkApp(), '/api/v1/admin/dashboard', {
      'x-api-key': 'good-key',
    });

    expect(res.status).toBe(200);
    expect(mockConvexQuery).toHaveBeenNthCalledWith(
      1,
      'internal.usageLog.successRate',
      { windowMs: 7 * 24 * 60 * 60 * 1000 },
    );
    expect(mockConvexQuery).toHaveBeenNthCalledWith(
      2,
      'internal.usageLog.getPlatformStats',
      {},
    );
    expect(mockConvexQuery).toHaveBeenNthCalledWith(
      3,
      'internal.usageLog.routingMetrics',
      { windowMs: 7 * 24 * 60 * 60 * 1000 },
    );
    expect(res.body).toMatchObject({
      successRate: { total: 3, rate: 1 },
      usage: {
        totalTokens: 123,
        totalCostMicrodollars: 456,
        totalCredits: 7,
        buildCount: 8,
      },
      routing: {
        routerAttempts: 3,
        routerAvailability: 1,
      },
      windowDays: 7,
    });
  });
});
