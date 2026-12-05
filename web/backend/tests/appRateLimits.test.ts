/**
 * The app buckets (app.read / app.write) with the real token-bucket limiter:
 * a runaway client gets a 429 the frontend understands, while the busiest
 * realistic user (see PEAK below) never does.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Label callers from a test header instead of a signed JWT/cookie.
vi.mock('../middleware/requestIdentity.js', () => ({
  resolveRateLimitIdentity: (req: any, _res: any, next: any) => {
    const sub = req.headers['x-test-user'];
    if (sub) req.rateLimitIdentity = { sub };
    next();
  },
}));

import app, { APP_READ_LIMITS, APP_WRITE_LIMITS } from '../app.js';
// @ts-expect-error JS module without types
import { resetBuckets } from '../middleware/rateLimit.js';

// Per-user peak req/min from the frontend polling survey (PR description):
// three workspace tabs building at once plus a settings/billing tab.
// Reads: WS-reconnect session restores 9-18, build-end git log + session
// lists 9, a failing models.list tRPC retry loop 40, focus refetches 5,
// admin dashboard polls 5. Writes: build-log PUTs 3 x 24, session saves 6,
// favorites/renames 5.
const PEAK = { 'app.read': 80, 'app.write': 85 };
// Reloading all three workspace tabs at once, before any polling starts.
const PAGE_LOAD_BURST = { 'app.read': 45, 'app.write': 3 };

let server: Server;
let base = '';
let now = 1_700_000_000_000;

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  resetBuckets();
  now = 1_700_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function hit(method: string, url: string, user?: string) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { 'content-type': 'application/json', ...(user ? { 'x-test-user': user } : {}) },
    body: method === 'GET' ? undefined : '{}',
  });
  const text = await res.text();
  return { status: res.status, retryAfter: res.headers.get('retry-after'), family: res.headers.get('x-ratelimit-family'), text };
}

describe('app bucket sizing', () => {
  it('gives every signed-in tier at least 5x the measured peak', () => {
    for (const tier of ['free', 'starter', 'builder'] as const) {
      expect(APP_READ_LIMITS[tier].capacity).toBeGreaterThanOrEqual(5 * PEAK['app.read']);
      expect(APP_READ_LIMITS[tier].refillPerSec * 60).toBeGreaterThanOrEqual(5 * PEAK['app.read']);
      expect(APP_WRITE_LIMITS[tier].capacity).toBeGreaterThanOrEqual(5 * PEAK['app.write']);
      expect(APP_WRITE_LIMITS[tier].refillPerSec * 60).toBeGreaterThanOrEqual(5 * PEAK['app.write']);
    }
    expect(APP_READ_LIMITS.pro.capacity).toBe(-1);
    expect(APP_WRITE_LIMITS.pro.capacity).toBe(-1);
    expect(APP_READ_LIMITS.anon.capacity).toBeLessThan(APP_READ_LIMITS.free.capacity);
    expect(APP_WRITE_LIMITS.anon.capacity).toBeLessThan(APP_WRITE_LIMITS.free.capacity);
  });
});

describe('app buckets under load', () => {
  it('answers a burst past the anonymous read bucket with 429, Retry-After and the rate_limited body', async () => {
    const capacity = APP_READ_LIMITS.anon.capacity;
    for (let i = 0; i < capacity; i += 1) {
      expect((await hit('GET', '/projects')).status).toBe(404);
    }
    const limited = await hit('GET', '/project/proj1/files');
    expect(limited.status).toBe(429);
    expect(Number(limited.retryAfter)).toBeGreaterThanOrEqual(1);
    expect(limited.family).toBe('app.read');
    expect(JSON.parse(limited.text)).toMatchObject({ error: 'rate_limited', retryAfter: Number(limited.retryAfter) });
  });

  it('charges the stripped and /api forms to the same bucket', async () => {
    const capacity = APP_WRITE_LIMITS.anon.capacity;
    for (let i = 0; i < capacity; i += 1) {
      await hit('POST', i % 2 ? '/favorites' : '/api/favorites');
    }
    expect((await hit('POST', '/favorites')).status).toBe(429);
    expect((await hit('POST', '/api/favorites')).status).toBe(429);
  });

  it('keeps each user in their own bucket', async () => {
    for (let i = 0; i < APP_WRITE_LIMITS.free.capacity; i += 1) {
      await hit('PUT', '/sessions/s1/build-log', 'user-a');
    }
    expect((await hit('PUT', '/sessions/s1/build-log', 'user-a')).status).toBe(429);
    expect((await hit('PUT', '/sessions/s1/build-log', 'user-b')).status).toBe(404);
  });

  it('never limits the exempt paths, however hard they are hit', async () => {
    for (let i = 0; i < APP_READ_LIMITS.anon.capacity + 20; i += 1) {
      for (const [method, url] of [
        ['POST', '/billing/webhook'],
        ['GET', '/health/live'],
        ['GET', '/project/proj1/preview-readiness'],
        ['POST', '/project/proj1/preview-token'],
      ]) {
        expect((await hit(method, url)).status).not.toBe(429);
      }
    }
  });

  it('never limits a signed-in user polling at the measured peak for ten minutes', async () => {
    const plan: Array<[string, string]> = [];
    for (let i = 0; i < PAGE_LOAD_BURST['app.read']; i += 1) plan.push(['GET', '/project/proj1/files']);
    for (let i = 0; i < PAGE_LOAD_BURST['app.write']; i += 1) plan.push(['PUT', '/sessions/s1/build-log']);
    for (const [method, url] of plan) {
      expect((await hit(method, url, 'busy-user')).status).not.toBe(429);
    }
    for (let minute = 0; minute < 10; minute += 1) {
      const reads = PEAK['app.read'];
      const writes = PEAK['app.write'];
      const total = reads + writes;
      for (let i = 0; i < total; i += 1) {
        now += 60_000 / total;
        const [method, url] = i < reads ? ['GET', '/sessions'] : ['POST', '/favorites'];
        expect((await hit(method, url, 'busy-user')).status).not.toBe(429);
      }
    }
  });
});
