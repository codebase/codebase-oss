import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const {
  mockListCredentials,
  mockStoreCredential,
  mockGetCredential,
  mockDeleteCredential,
} = vi.hoisted(() => ({
  mockListCredentials: vi.fn(),
  mockStoreCredential: vi.fn(),
  mockGetCredential: vi.fn(),
  mockDeleteCredential: vi.fn(),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, _res: any, next: any) => {
    req.auth = { sub: 'user-1', client_id: 'session' };
    next();
  },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../services/credentialVaultService.js', () => ({
  listCredentials: (...args: any[]) => mockListCredentials(...args),
  storeCredential: (...args: any[]) => mockStoreCredential(...args),
  getCredential: (...args: any[]) => mockGetCredential(...args),
  deleteCredential: (...args: any[]) => mockDeleteCredential(...args),
}));

import credentialsRoutes from '../routes/credentials.js';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(credentialsRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mockListCredentials.mockReset();
  mockStoreCredential.mockReset();
  mockGetCredential.mockReset();
  mockDeleteCredential.mockReset();
});

async function request(
  method: string,
  path: string,
  options: { body?: unknown } = {},
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: options.body ? { 'content-type': 'application/json' } : undefined,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  return {
    status: response.status,
    json: await response.json().catch(async () => ({ text: await response.text() })),
  };
}

describe('credentials routes', () => {
  it('lists stored credentials for the signed-in user', async () => {
    mockListCredentials.mockResolvedValueOnce([
      {
        integrationSlug: 'vercel',
        label: 'Production deploy token',
      },
    ]);

    const res = await request('GET', '/api/credentials');

    expect(res.status).toBe(200);
    expect(mockListCredentials).toHaveBeenCalledWith('user-1');
    expect(res.json).toEqual({
      credentials: [
        {
          integrationSlug: 'vercel',
          label: 'Production deploy token',
        },
      ],
    });
  });

  it('rejects incomplete create payloads before touching the vault service', async () => {
    const res = await request('POST', '/api/credentials', {
      body: {
        integrationSlug: 'vercel',
        label: 'Missing plaintext',
      },
    });

    expect(res.status).toBe(400);
    expect(res.json).toEqual({ error: 'integrationSlug, plaintext, and label are required' });
    expect(mockStoreCredential).not.toHaveBeenCalled();
  });

  it('stores credentials through the authenticated route', async () => {
    mockStoreCredential.mockResolvedValueOnce({
      stored: true,
      integrationSlug: 'github',
      label: 'GitHub OAuth',
    });

    const res = await request('POST', '/api/credentials', {
      body: {
        integrationSlug: 'github',
        credentialType: 'oauth_token',
        plaintext: 'gho_secret',
        label: 'GitHub OAuth',
        scope: 'project',
        projectIds: ['proj-1'],
      },
    });

    expect(res.status).toBe(200);
    expect(mockStoreCredential).toHaveBeenCalledWith('user-1', {
      integrationSlug: 'github',
      credentialType: 'oauth_token',
      plaintext: 'gho_secret',
      label: 'GitHub OAuth',
      scope: 'project',
      projectIds: ['proj-1'],
      expiresAt: undefined,
    });
    expect(res.json).toEqual({
      stored: true,
      integrationSlug: 'github',
      label: 'GitHub OAuth',
    });
  });

  it('retrieves a stored credential by integration slug', async () => {
    mockGetCredential.mockResolvedValueOnce({
      integrationSlug: 'cloudflare',
      credentialType: 'api_key',
      label: 'Cloudflare API token',
      plaintext: 'cf_secret',
    });

    const res = await request('GET', '/api/credentials/cloudflare');

    expect(res.status).toBe(200);
    expect(mockGetCredential).toHaveBeenCalledWith('user-1', 'cloudflare');
    expect(res.json).toEqual({
      integrationSlug: 'cloudflare',
      credentialType: 'api_key',
      label: 'Cloudflare API token',
      plaintext: 'cf_secret',
    });
  });

  it('returns 404 when deleting an unknown credential slug', async () => {
    mockDeleteCredential.mockResolvedValueOnce(null);

    const res = await request('DELETE', '/api/credentials/missing');

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Credential not found' });
  });

  it('deletes stored credentials by integration slug', async () => {
    mockDeleteCredential.mockResolvedValueOnce({ deleted: true });

    const res = await request('DELETE', '/api/credentials/vercel');

    expect(res.status).toBe(200);
    expect(mockDeleteCredential).toHaveBeenCalledWith('user-1', 'vercel');
    expect(res.json).toEqual({ deleted: true });
  });
});
