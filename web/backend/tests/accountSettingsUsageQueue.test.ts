import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mockGetBuildQueueStats = vi.fn();

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, _res: any, next: any) => {
    req.auth = { sub: 'acct-1' };
    next();
  },
}));

vi.mock('../lib/buildQueue.js', () => ({
  getBuildQueueStats: (...args: any[]) => mockGetBuildQueueStats(...args),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: vi.fn(),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import accountSettingsRoutes from '../routes/accountSettings.js';
import { invokeJson } from './helpers/expressHarness.js';

let app: express.Express;

beforeAll(() => {
  app = express();
  app.use(accountSettingsRoutes);
});

beforeEach(() => {
  mockGetBuildQueueStats.mockReset();
});

describe('account settings usage queue endpoint', () => {
  it('returns the authenticated build queue snapshot', async () => {
    mockGetBuildQueueStats.mockResolvedValue({
      active: 2,
      waiting: 3,
      delayed: 1,
      completed: 48,
      failed: 4,
    });

    const res = await invokeJson(app, 'GET', '/api/settings/usage-queue');

    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      queue: {
        active: 2,
        waiting: 3,
        delayed: 1,
        completed: 48,
        failed: 4,
      },
    });
    expect(typeof (res.json as any).queue.updatedAt).toBe('number');
  });

  it('returns 503 when queue stats are unavailable', async () => {
    mockGetBuildQueueStats.mockRejectedValue(new Error('redis offline'));

    const res = await invokeJson(app, 'GET', '/api/settings/usage-queue');

    expect(res.status).toBe(503);
    expect(res.json).toEqual({ error: 'build queue unavailable' });
  });
});
