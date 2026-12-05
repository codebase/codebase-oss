/**
 * The pre-auth /api/v1/deploys bucket sees every agent as anonymous (keyed by
 * IP), so it must not throttle status polling. On 2026-10-03 a single
 * publish → status → republish → rollback flow got 429s on production.
 * Publishing itself stays tightly bounded per account, after the key is known.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import app from '../app.js';
// @ts-expect-error JS module without types
import { resetBuckets } from '../middleware/rateLimit.js';
// @ts-expect-error JS module without types
import { DEPLOY_CREATE_LIMITS } from '../routes/v1/deploys.js';

let server: Server;
let base = '';

beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
beforeEach(() => resetBuckets());

describe('deploy rate limits', () => {
  it('lets an agent poll deploy status far beyond the old 2-per-minute anonymous cap', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      const res = await fetch(`${base}/api/v1/deploys/codebase/cb-00000000-1`);
      await res.arrayBuffer();
      statuses.push(res.status);
    }
    // Unauthenticated, so the route answers 401 — but never the app bucket's 429.
    expect(statuses.filter((s) => s === 429)).toEqual([]);
  });

  it('keeps publishing, rollback and unpublish on a tight per-plan bucket', () => {
    expect(DEPLOY_CREATE_LIMITS.free).toEqual({ capacity: 5, refillPerSec: 5 / 60 });
    expect(DEPLOY_CREATE_LIMITS.anon.capacity).toBeLessThan(DEPLOY_CREATE_LIMITS.free.capacity);
    expect(DEPLOY_CREATE_LIMITS.pro.capacity).toBe(-1);
  });
});
