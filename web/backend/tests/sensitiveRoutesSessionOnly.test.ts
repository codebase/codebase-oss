/**
 * Decrypted secrets, account export/deletion and device-login approval are
 * for the owner at the keyboard. A bearer token (CLI, device flow, attach
 * token) is refused whatever its scopes; the browser session still works.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => null),
  convexMutation: vi.fn(async () => ({ ok: false, reason: 'not_found' })),
  convexClient: () => ({ query: vi.fn(async () => []), mutation: vi.fn(async () => ({})) }),
  isConvexAvailable: () => true,
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_r: any, _s: any, next: any) => next(),
}));
vi.mock('../services/credentialVaultService.js', () => ({
  listCredentials: vi.fn(async () => []),
  storeCredential: vi.fn(async () => ({})),
  getCredential: vi.fn(async () => ({ slug: 'x', value: 'plaintext-secret' })),
  deleteCredential: vi.fn(async () => true),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: vi.fn(async () => ({ id: 'p1', userId: 'owner@example.com', path: '/nonexistent' })) },
}));

// @ts-expect-error — plain JS module
const { createJWT } = await import('../routes/oauth.js');
// @ts-expect-error — plain JS module
const { default: oauthRoutes } = await import('../routes/oauth.js');
// @ts-expect-error — plain JS module
const { default: credentialsRoutes } = await import('../routes/credentials.js');
// @ts-expect-error — plain JS module
const { default: accountSettingsRoutes } = await import('../routes/accountSettings.js');
// @ts-expect-error — plain JS module
const { default: projectSecretsRoutes } = await import('../routes/projectSecrets.js');

let server: http.Server;
let port: number;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(oauthRoutes);
  app.use(credentialsRoutes);
  app.use(accountSettingsRoutes);
  app.use(projectSecretsRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

function call(method: string, path: string, token: string, body?: unknown): Promise<number> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port, path, method,
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
      },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode || 0));
    });
    req.on('error', reject);
    req.end(payload);
  });
}

const cliToken = createJWT({ sub: 'owner@example.com', client_id: 'codebase-cli', scopes: ['inference', 'projects', 'credits'] }, 300);
const inferenceOnly = createJWT({ sub: 'owner@example.com', client_id: 'codebase-cli', scopes: ['inference'] }, 300);
const browserToken = createJWT({ sub: 'owner@example.com', client_id: 'session', scopes: ['inference', 'projects', 'credits'] }, 300);

const ROUTES: Array<[string, string, unknown?]> = [
  ['GET', '/api/credentials'],
  ['POST', '/api/credentials', { slug: 'x', value: 'y' }],
  ['GET', '/api/credentials/x'],
  ['DELETE', '/api/credentials/x'],
  ['GET', '/api/settings/export'],
  ['POST', '/api/settings/delete-account', { confirm: true }],
  ['POST', '/oauth/device/decision', { user_code: 'ABCD-EFGH', approve: true }],
  ['GET', '/api/projects/p1/secrets'],
  ['POST', '/api/projects/p1/secrets', { name: 'KEY', value: 'v' }],
  ['DELETE', '/api/projects/p1/secrets/KEY'],
];

describe('session-only sensitive routes', () => {
  it.each(ROUTES)('refuses an inference-only bearer on %s %s', async (method, path, body) => {
    expect(await call(method, path, inferenceOnly, body)).toBe(403);
  });

  it.each(ROUTES)('refuses a full-scope CLI bearer on %s %s', async (method, path, body) => {
    expect(await call(method, path, cliToken, body)).toBe(403);
  });

  it('still serves the browser session token', async () => {
    expect(await call('GET', '/api/credentials/x', browserToken)).toBe(200);
    expect(await call('GET', '/api/projects/p1/secrets', browserToken)).not.toBe(403);
  });
});
