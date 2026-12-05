/**
 * `scope` is a space-separated string. Any other JSON type used to reach
 * `scope.split` and crash the request into a 500.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => ({ clientId: 'c', scopes: ['inference'], redirectUris: ['http://localhost/cb'] })),
  convexMutation: vi.fn(async () => ({})),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_r: any, _s: any, next: any) => next(),
}));

// @ts-expect-error — plain JS module
const { default: oauthRoutes } = await import('../routes/oauth.js');

let server: http.Server;
let base = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(oauthRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function post(path: string, body: unknown) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe('oauth scope parameter type', () => {
  it.each([['inference'], { a: 1 }, 42, true])('authorize refuses scope=%j with 400', async (scope) => {
    const res = await post('/oauth/authorize', {
      client_id: 'c', redirect_uri: 'http://localhost/cb', code_challenge: 'x', code_challenge_method: 'S256',
      scope, state: 's', user_id: 'u',
    });
    expect(res.status).toBe(400);
  });

  it.each([['inference'], { a: 1 }, 42])('device authorization refuses scope=%j with 400', async (scope) => {
    const res = await post('/oauth/device/code', { client_id: 'c', scope });
    expect(res.status).toBe(400);
  });
});
