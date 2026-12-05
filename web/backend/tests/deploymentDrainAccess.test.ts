/**
 * /health/deployment-drain is a loopback-only control for the deploy script.
 * A request the edge proxy forwarded from the internet also arrives from
 * 127.0.0.1, so any forwarding header marks it as external.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/healthChecks.js', () => ({ runHealthChecks: vi.fn(async () => ({ status: 'ok', checks: {} })) }));
vi.mock('../lib/buildQueue.js', () => ({ getBuildQueueStats: vi.fn(async () => ({ active: 0, waiting: 0 })) }));

// @ts-expect-error — plain JS module
const { default: healthRoutes } = await import('../routes/health.js');
// @ts-expect-error — plain JS module
const { endBuildDrain, getBuildDrainState } = await import('../agent/buildDrainState.js');

let server: http.Server;
let port: number;

beforeAll(async () => {
  const app = express();
  app.use(healthRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => endBuildDrain());

function call(method: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: '/health/deployment-drain', method, headers }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode || 0));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('deployment drain access', () => {
  it('serves the deploy script (plain loopback curl)', async () => {
    expect(await call('POST')).toBe(200);
    expect(getBuildDrainState().draining).toBe(true);
    expect(await call('GET')).toBe(200);
    expect(await call('DELETE')).toBe(200);
  });

  it.each([
    ['X-Forwarded-For', '203.0.113.7'],
    ['X-Forwarded-Host', 'codebase.design'],
    ['X-Real-IP', '203.0.113.7'],
    ['CF-Connecting-IP', '203.0.113.7'],
    ['Forwarded', 'for=203.0.113.7'],
  ])('refuses a proxied request carrying %s', async (header, value) => {
    for (const method of ['POST', 'GET', 'DELETE']) {
      expect(await call(method, { [header]: value })).toBe(404);
    }
    expect(getBuildDrainState().draining).toBe(false);
  });
});
