/**
 * The edge forwards codebase.design/api/v1/* unchanged but strips /api from
 * every other /api/* request, so a limiter mounted only on '/api/...' never
 * sees production traffic. Each limiter must cover the stripped form of
 * exactly the paths it covers unstripped — once per request, and never the
 * health, preview or asset paths that are unlimited on purpose.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

const { applied } = vi.hoisted(() => ({ applied: [] as string[] }));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: (opts: { family?: string } = {}) => (_req: any, _res: any, next: any) => {
    applied.push(opts.family || 'default');
    next();
  },
}));
vi.mock('../middleware/requestIdentity.js', () => ({
  resolveRateLimitIdentity: (_req: any, _res: any, next: any) => {
    applied.push('identity');
    next();
  },
}));

import app, { hasDedicatedApiRateLimit } from '../app.js';

let server: Server;
let base = '';

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  applied.length = 0;
});

async function limitersFor(method: string, url: string) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: method === 'GET' ? undefined : '{}',
  });
  await res.arrayBuffer();
  return [...applied];
}

describe('rate limits on edge-stripped paths', () => {
  for (const [method, url, family] of [
    ['GET', '/referrals/stats', 'referrals'],
    ['GET', '/api/referrals/stats', 'referrals'],
    ['POST', '/sessions/save', 'session.save'],
    ['POST', '/api/sessions/save', 'session.save'],
    ['POST', '/mcp', 'mcp'],
    ['POST', '/api/mcp', 'mcp'],
    ['GET', '/api/v1/builds/sess-1/status', 'builds.api'],
    ['POST', '/api/v1/deploys', 'deploys'],
  ]) {
    it(`applies only the ${family} limiter to ${method} ${url}`, async () => {
      expect(await limitersFor(method, url)).toEqual(['identity', family]);
    });
  }

  for (const [method, url] of [
    ['GET', '/credentials'],
    ['POST', '/settings/profile'],
    ['POST', '/enhance-prompt'],
    ['GET', '/published-analytics/proj1/summary'],
    ['GET', '/oauth/vercel/start'],
    ['POST', '/workspace/proj1/share'],
    ['GET', '/api/credentials'],
    ['GET', '/api/v1/projects'],
  ]) {
    it(`applies the global API limiter once to ${method} ${url}`, async () => {
      expect(await limitersFor(method, url)).toEqual(['identity', 'api']);
    });
  }

  for (const [method, url, family] of [
    ['GET', '/project/proj1/files', 'app.read'],
    ['GET', '/api/project/proj1/files', 'app.read'],
    ['GET', '/project/proj1/read-file?path=a.ts', 'app.read'],
    ['PUT', '/project/proj1/write-file', 'app.write'],
    ['GET', '/projects', 'app.read'],
    ['GET', '/api/projects', 'app.read'],
    ['GET', '/sessions', 'app.read'],
    ['GET', '/sessions/sess-1', 'app.read'],
    ['PUT', '/sessions/sess-1/build-log', 'app.write'],
    ['DELETE', '/api/sessions/sess-1', 'app.write'],
    ['POST', '/favorites', 'app.write'],
    ['POST', '/api/favorites', 'app.write'],
    ['DELETE', '/favorites/proj1', 'app.write'],
    ['GET', '/billing/packs', 'app.read'],
    ['GET', '/api/billing/packs', 'app.read'],
    ['GET', '/inference/models', 'app.read'],
    ['GET', '/cli/projects', 'app.read'],
    ['GET', '/cli/assets', 'app.read'],
    ['GET', '/oauth/userinfo', 'app.read'],
    ['POST', '/oauth/authorize', 'app.write'],
    ['POST', '/oauth/connect', 'app.write'],
    ['GET', '/agent/status', 'app.read'],
    ['POST', '/agent/build', 'app.write'],
    ['GET', '/admin/dashboard/provider-health', 'app.read'],
    ['GET', '/auth/wallet/session', 'app.read'],
    ['POST', '/email/welcome', 'app.write'],
    ['GET', '/api-docs/json', 'app.read'],
    ['GET', '/trpc/models.list?batch=1&input=%7B%7D', 'app.read'],
    ['GET', '/api/trpc/credits.balance', 'app.read'],
    ['POST', '/trpc/sessions.save', 'app.write'],
  ]) {
    it(`charges ${method} ${url} to ${family} once, never to the global bucket`, async () => {
      expect(await limitersFor(method, url)).toEqual(['identity', family]);
    });
  }

  for (const [method, url] of [
    ['POST', '/billing/checkout'],
    ['POST', '/inference/chat/completions'],
    ['POST', '/oauth/register'],
    ['POST', '/project/proj1/generate-image'],
  ]) {
    it(`leaves ${method} ${url} to its route-level limiter alone`, async () => {
      expect(await limitersFor(method, url)).toEqual([]);
    });
  }

  for (const [method, url] of [
    ['POST', '/billing/webhook'],
    ['POST', '/api/billing/webhook'],
    ['POST', '/api/oauth/token'],
    ['GET', '/api/project/proj1/preview-readiness'],
    ['POST', '/project/proj1/preview-token'],
    ['GET', '/health'],
    ['GET', '/health/live'],
    ['GET', '/preview/proj1/index.js'],
    ['GET', '/gallery-preview/proj1/index.html'],
    ['GET', '/project/proj1/preview-readiness'],
    ['GET', '/project/proj1/preview-token'],
    ['POST', '/oauth/token'],
    ['GET', '/calculator/index.html'],
    ['GET', '/v1/prompts'],
  ]) {
    it(`leaves ${method} ${url} unlimited, as it is today`, async () => {
      expect(await limitersFor(method, url)).toEqual([]);
    });
  }

  it('reports dedicated limiters for both forms', () => {
    for (const originalUrl of ['/referrals/stats', '/sessions/save?project=x', '/mcp']) {
      expect(hasDedicatedApiRateLimit({ originalUrl })).toBe(true);
    }
    expect(hasDedicatedApiRateLimit({ originalUrl: '/credentials' })).toBe(false);
    expect(hasDedicatedApiRateLimit({ originalUrl: '/mcp-other' })).toBe(false);
  });
});
