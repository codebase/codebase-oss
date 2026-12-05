import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';

const mockListUserPrompts = vi.fn();
const mockCreatePrompt = vi.fn();
const mockDeletePrompt = vi.fn();

vi.mock('../services/promptsService.js', () => ({
  getStats: vi.fn(),
  listSharedPrompts: vi.fn(),
  listSharedSample: vi.fn(),
  listTags: vi.fn(),
  listUserPrompts: (...args: any[]) => mockListUserPrompts(...args),
  listUserTags: vi.fn(async () => []),
  createPrompt: (...args: any[]) => mockCreatePrompt(...args),
  updatePrompt: vi.fn(),
  deletePrompt: (...args: any[]) => mockDeletePrompt(...args),
  toggleFavorite: vi.fn(),
  incrementUsage: vi.fn(),
  incrementEditCount: vi.fn(),
  saveToLibrary: vi.fn(),
}));

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: () => (req: any, res: any, next: any) => {
    if (req.headers['x-api-key'] !== 'good-key') {
      return res.status(401).json({ error: 'API key required' });
    }
    req.userId = 'api-user';
    req.apiKey = { scopes: ['prompts:write'] };
    next();
  },
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, res: any, next: any) => {
    if (req.headers['x-test-session'] !== 'ok') {
      return res.status(401).json({ error: 'missing_auth' });
    }
    req.auth = { sub: 'session-user', scopes: ['projects'], client_id: 'session' };
    next();
  },
}));

vi.mock('../lib/convexClient.js', () => ({
  isConvexAvailable: vi.fn(async () => ({ available: true })),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import promptsRoutes from '../routes/v1/prompts.js';

let server: http.Server;
let baseUrl = '';

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(promptsRoutes);
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const addr = server.address() as any;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mockListUserPrompts.mockReset();
  mockCreatePrompt.mockReset();
  mockDeletePrompt.mockReset();
  mockListUserPrompts.mockResolvedValue([]);
  mockCreatePrompt.mockResolvedValue({ clientPromptId: 'prompt-1' });
  mockDeletePrompt.mockResolvedValue(undefined);
});

async function request(
  method: string,
  path: string,
  options: { headers?: Record<string, string>; body?: unknown } = {},
) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  return {
    status: res.status,
    json: await res.json().catch(async () => ({ text: await res.text() })),
  };
}

describe('v1 prompts auth identity', () => {
  it('rejects /me reads without authenticated identity', async () => {
    const res = await request('GET', '/api/v1/prompts/me?userId=spoofed');
    expect(res.status).toBe(401);
    expect(mockListUserPrompts).not.toHaveBeenCalled();
  });

  it('uses the authenticated session identity for /me reads', async () => {
    const res = await request('GET', '/api/v1/prompts/me?userId=spoofed&tag=dev', {
      headers: { 'x-test-session': 'ok' },
    });

    expect(res.status).toBe(200);
    expect(mockListUserPrompts).toHaveBeenCalledWith({
      userId: 'session-user',
      tag: 'dev',
      limit: 100,
    });
  });

  it('uses the API key identity for prompt creation and ignores body.userId', async () => {
    const res = await request('POST', '/api/v1/prompts', {
      headers: { 'x-api-key': 'good-key' },
      body: {
        userId: 'spoofed-user',
        title: 'Saved prompt',
        content: 'Build it',
        visibility: 'private',
      },
    });

    expect(res.status).toBe(200);
    expect(mockCreatePrompt).toHaveBeenCalledWith({
      userId: 'api-user',
      title: 'Saved prompt',
      content: 'Build it',
      description: undefined,
      tags: [],
      visibility: 'private',
    });
  });

  it('uses the API key identity for deletes and ignores query userId', async () => {
    const res = await request('DELETE', '/api/v1/prompts/prompt-1?userId=spoofed-user', {
      headers: { 'x-api-key': 'good-key' },
    });

    expect(res.status).toBe(200);
    expect(mockDeletePrompt).toHaveBeenCalledWith({
      clientPromptId: 'prompt-1',
      userId: 'api-user',
    });
  });
});
