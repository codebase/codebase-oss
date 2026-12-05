import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const { mockConvexMutation, mockConvexQuery, mockConvexQueryAs } = vi.hoisted(() => ({
  mockConvexMutation: vi.fn(),
  mockConvexQuery: vi.fn(),
  mockConvexQueryAs: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  // Owner-scoped reads go through the acting client so the admin-key request
  // carries the authenticated user's identity (summaryForProject binds to the
  // verified token subject, not a userId argument).
  convexQueryAs: (...args: any[]) => mockConvexQueryAs(...args),
}));

// The route lazily imports convex/_generated/api.js via a computed dynamic import
// assembled at runtime: ['..','..','convex','_generated','api.js'].join('/').
// Vitest's Vite dev server resolves relative paths that climb above the project root
// (web/backend/) to the filesystem root, so ../../convex/_generated/api.js from
// routes/ becomes /convex/_generated/api.js. Mock that resolved path so getApi()
// returns a non-null stub and the route proceeds past the 503 guard.
vi.mock('/convex/_generated/api.js', () => ({
  api: { publishedAnalytics: { summaryForProject: 'stub:summaryForProject' } },
  // recordPageView is internal: only this collector may write page views.
  internal: { publishedAnalytics: { recordPageView: 'stub:recordPageView' } },
  components: {},
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, _res: any, next: any) => {
    req.auth = { sub: 'owner-1' };
    next();
  },
}));

import publishedAnalyticsRoutes from '../routes/publishedAnalytics.js';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  const instance = express();
  instance.use(express.json());
  instance.use(publishedAnalyticsRoutes);
  server = instance.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mockConvexMutation.mockReset();
  mockConvexQuery.mockReset();
    mockConvexQueryAs.mockReset();
});

describe('published analytics routes', () => {
  it('records a cookie-free pageview payload', async () => {
    mockConvexMutation.mockResolvedValueOnce({ tracked: true });

    const res = await fetch(`${baseUrl}/api/published-analytics/pageview`, {
      method: 'POST',
      headers: {
        'User-Agent': 'Mozilla/5.0 Chrome/120',
        'Content-Type': 'text/plain',
      },
      body: JSON.stringify({
        projectId: 'proj-1',
        path: '/docs?utm=demo',
        referrer: 'https://example.com/post',
        deviceType: 'mobile',
      }),
    });

    expect(res.status).toBe(202);
    expect(mockConvexMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        projectId: 'proj-1',
        path: '/docs?utm=demo',
        referrerHost: 'example.com',
        deviceType: 'mobile',
        browser: 'chrome',
      }),
    );
  });

  it('returns owner analytics summaries through the authenticated endpoint', async () => {
    mockConvexQueryAs.mockResolvedValueOnce({ totalViews: 3, topPages: [] });

    const res = await fetch(`${baseUrl}/api/published-analytics/proj-1/summary?windowDays=7`);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.summary.totalViews).toBe(3);
    // Identity is stamped onto the call (first arg), not passed as a spoofable
    // userId argument.
    expect(mockConvexQueryAs).toHaveBeenCalledWith(
      'owner-1',
      expect.anything(),
      { projectId: 'proj-1', windowDays: 7 },
    );
  });

  // codebase.design/api/published-analytics/... reaches Express with /api
  // stripped by the edge.
  it('records a pageview on the edge-stripped path', async () => {
    mockConvexMutation.mockResolvedValueOnce({ tracked: true });

    const res = await fetch(`${baseUrl}/published-analytics/pageview`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ projectId: 'proj-1', path: '/' }),
    });

    expect(res.status).toBe(202);
    expect(mockConvexMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ projectId: 'proj-1', path: '/' }),
    );
  });

  it('serves the owner summary on the edge-stripped path', async () => {
    mockConvexQueryAs.mockResolvedValueOnce({ totalViews: 5, topPages: [] });

    const res = await fetch(`${baseUrl}/published-analytics/proj-1/summary?windowDays=7`);

    expect(res.status).toBe(200);
    expect((await res.json()).summary.totalViews).toBe(5);
  });
});
