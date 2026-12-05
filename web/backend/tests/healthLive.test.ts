/**
 * /health/live is the URL external uptime monitors hit (see
 * docs/runbooks/uptime-monitoring.md). It must answer 200 without auth and
 * without running the dependency probes, so a Convex or provider outage
 * never looks like "the backend is dead".
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const runHealthChecks = vi.fn(async () => ({ status: 'down', checks: {} }));
vi.mock('../lib/healthChecks.js', () => ({ runHealthChecks }));

// @ts-expect-error — plain JS module
const { default: healthRoutes } = await import('../routes/health.js');

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(healthRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('in-process health monitor', () => {
  it('runs the dependency checks on its own interval, never overlapping', async () => {
    vi.useFakeTimers();
    try {
      const actual = await vi.importActual<any>('../lib/healthChecks.js');
      let release: () => void = () => {};
      const run = vi.fn(() => new Promise<void>((r) => { release = r; }));
      actual.startHealthMonitor({ intervalMs: 1_000, run });
      await vi.advanceTimersByTimeAsync(1_000);
      await vi.advanceTimersByTimeAsync(1_000); // first run still in flight
      expect(run).toHaveBeenCalledTimes(1);
      release();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(run).toHaveBeenCalledTimes(2);
      actual.stopHealthMonitor();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('GET /health/live', () => {
  it('returns 200 without credentials and without running dependency probes', async () => {
    const res = await fetch(`${baseUrl}/health/live`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'ok' });
    expect(runHealthChecks).not.toHaveBeenCalled();
  });

  it('stays 200 while the aggregate /health reports down', async () => {
    expect((await fetch(`${baseUrl}/health`)).status).toBe(503);
    expect((await fetch(`${baseUrl}/health/live`)).status).toBe(200);
  });
});

describe('GET /health/whoami', () => {
  it('echoes the client IP the backend derives, using the production trust rule', async () => {
    // Production: Caddy on the edge is the one trusted hop and writes the
    // visitor's address as the last X-Forwarded-For entry.
    const app = express();
    app.set('trust proxy', 1);
    app.use(healthRoutes);
    const s = http.createServer(app);
    await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${(s.address() as AddressInfo).port}/health/whoami`;
      const res = await fetch(url, { headers: { 'x-forwarded-for': '6.6.6.6, 74.143.56.82' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toEqual({ ip: '74.143.56.82' });
      // A forged first entry never wins; with no header the peer is used.
      const direct = await fetch(url);
      expect((await direct.json()).ip).toBe('127.0.0.1');
    } finally {
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  });
});
