/**
 * /app-api/<appId>/* forwards to the TrailBase orchestrator under
 * /proxy/<appId>/. The tail must not climb out of that prefix, and the
 * platform's own credentials must not travel to a generated app's backend.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const upstream = vi.hoisted(() => ({ port: 0, seen: [] as Array<{ url: string; headers: http.IncomingHttpHeaders }> }));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_r: any, _s: any, next: any) => next(),
}));
vi.mock('../lib/appApiToken.js', () => ({
  verifyAppApiToken: (_appId: string, token: string) => token === 'good',
}));

let upstreamServer: http.Server;
let server: http.Server;
let base = '';

beforeAll(async () => {
  upstreamServer = http.createServer((req, res) => {
    upstream.seen.push({ url: req.url || '', headers: req.headers });
    res.end('ok');
  });
  await new Promise<void>((resolve) => upstreamServer.listen(0, '127.0.0.1', resolve));
  process.env.TRAILBASE_HOST = '127.0.0.1';
  process.env.TRAILBASE_CONTROL_PORT = String((upstreamServer.address() as AddressInfo).port);
  const { default: appApiProxy } = await import('../routes/appApiProxy.js');
  const app = express();
  app.use(appApiProxy);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => upstreamServer.close(() => resolve()));
});

beforeEach(() => { upstream.seen.length = 0; });

function get(path: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = new URL(base);
    // Raw path: fetch() would normalise the dot segments away.
    const req = http.request({ host: url.hostname, port: url.port, path, headers: { 'x-app-token': 'good', ...headers } }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode || 0));
    });
    req.on('error', reject);
    req.end();
  });
}

describe('app-api proxy hardening', () => {
  it.each([
    '/app-api/app1/../../admin/users',
    '/app-api/app1/api/..%2f..%2fadmin',
    '/app-api/app1/%2e%2e/%2e%2e/admin',
    '/app-api/app1/api/..\\..\\admin',
  ])('refuses %s without contacting the orchestrator', async (path) => {
    expect(await get(path)).toBe(400);
    expect(upstream.seen).toHaveLength(0);
  });

  it('forwards a normal request under the app prefix', async () => {
    expect(await get('/app-api/app1/api/records/v1/todos?limit=5')).toBe(200);
    expect(upstream.seen[0].url).toBe('/proxy/app1/api/records/v1/todos?limit=5');
  });

  it('strips platform credentials but keeps the app\'s own auth header', async () => {
    await get('/app-api/app1/api/records/v1/todos', {
      cookie: '__Secure-next-auth.session-token=platform; cb_anon=v1.x.y; __Host-codebase_preview=pv; app_pref=dark',
      authorization: 'Bearer trailbase-user-token',
    });
    const headers = upstream.seen[0].headers;
    expect(headers.cookie).toBe('app_pref=dark');
    expect(headers.authorization).toBe('Bearer trailbase-user-token');
    expect(headers['x-app-token']).toBeUndefined();
  });

  it('drops an Authorization header that carries a Codebase API key', async () => {
    await get('/app-api/app1/api/records/v1/todos', { authorization: 'Bearer cb_live_secret' });
    expect(upstream.seen[0].headers.authorization).toBeUndefined();
  });
});
