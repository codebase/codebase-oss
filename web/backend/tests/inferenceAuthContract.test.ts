import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error — plain JS modules
import inferenceRoutes from '../routes/inference.js';
// @ts-expect-error — plain JS module
import { createJWT } from '../routes/oauth.js';

const source = readFileSync(
  fileURLToPath(new URL('../routes/inference.js', import.meta.url)),
  'utf8',
);

describe('inference authentication contract', () => {
  it('uses scoped platform auth on every inference route', () => {
    expect(source).toContain("const requireInferenceAuth = requirePlatformAuth({ scopes: ['inference'] })");
    expect(source.match(/requireInferenceAuth/g)).toHaveLength(4);
    expect(source).not.toMatch(/\brequireAuth\b/);
  });
});

describe('inference route authentication', () => {
  let server: ReturnType<ReturnType<typeof express>['listen']>;
  let baseUrl: string;

  beforeAll(async () => {
    process.env.GATEWAY_API_KEY = 'test-inference-key';
    const app = express();
    app.use(express.json());
    app.use(inferenceRoutes);
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    delete process.env.GATEWAY_API_KEY;
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  });

  it('accepts an issued/static Codebase key through X-API-Key', async () => {
    const response = await fetch(`${baseUrl}/inference/models`, {
      headers: { 'X-API-Key': 'test-inference-key' },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ models: expect.any(Array) });
  });

  it('keeps OAuth Bearer authentication working', async () => {
    const token = createJWT({ sub: 'oauth-user', client_id: 'cli', scopes: ['inference'] }, 3600);
    const response = await fetch(`${baseUrl}/inference/models`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ models: expect.any(Array) });
  });

  it('rejects an invalid Bearer token', async () => {
    const response = await fetch(`${baseUrl}/inference/models`, {
      headers: { Authorization: 'Bearer not-a-token' },
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'invalid_token' });
  });
});
