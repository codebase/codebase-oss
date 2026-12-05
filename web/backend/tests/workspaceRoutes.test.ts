import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const { authState, mockConvexMutation, mockConvexQuery } = vi.hoisted(() => ({
  authState: { sub: 'user-1', scopes: [] as string[] },
  mockConvexMutation: vi.fn(),
  mockConvexQuery: vi.fn(),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, _res: any, next: any) => {
    req.auth = { sub: authState.sub, scopes: [...authState.scopes] };
    next();
  },
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

// sessions.* and shareTokens.* are internal* in convex (see
// convexSensitiveInternal), so the route resolves them off `internal`.
vi.mock('../../convex/_generated/api.js', () => ({
  api: {},
  internal: {
    sessions: {
      get: 'api.sessions.get',
    },
    shareTokens: {
      create: 'api.shareTokens.create',
      listByWorkspace: 'api.shareTokens.listByWorkspace',
      revoke: 'api.shareTokens.revoke',
    },
  },
}));

import workspaceRoutes from '../routes/workspace.js';

let app: express.Express;

beforeAll(() => {
  app = express();
  app.use(workspaceRoutes);
});

beforeEach(() => {
  authState.sub = 'user-1';
  authState.scopes = [];
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
});

async function request(
  method: string,
  path: string,
  options: { body?: unknown } = {},
) {
  return new Promise<{ status: number; json: any }>((resolve) => {
    const handler = (app as any).handle.bind(app);
    const req: any = {
      method,
      url: path,
      originalUrl: path,
      headers: options.body ? { 'content-type': 'application/json' } : {},
      query: {},
      params: {},
      body: options.body,
      get(name: string) { return (this.headers as any)[name.toLowerCase()]; },
      app,
      socket: { remoteAddress: '127.0.0.1' },
    };
    const res: any = {
      statusCode: 200,
      headers: {},
      _chunks: [] as Buffer[],
      setHeader(k: string, v: string) { this.headers[k] = v; },
      getHeader(k: string) { return this.headers[k]; },
      status(c: number) { this.statusCode = c; return this; },
      end(chunk?: any) {
        const out = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : (chunk ?? '');
        try {
          resolve({ status: this.statusCode, json: JSON.parse(out || '{}') });
        } catch {
          resolve({ status: this.statusCode, json: { text: out + this._chunks.join('') } });
        }
      },
      send(chunk?: any) { this.end(chunk); },
      json(obj: unknown) { this.setHeader('content-type', 'application/json'); this.end(JSON.stringify(obj)); },
      write(chunk: any) { this._chunks.push(Buffer.from(String(chunk))); return true; },
      headersSent: false,
      writableEnded: false,
      on() { /* no-op */ },
    };
    handler(req, res, () => resolve({ status: 404, json: { text: 'no route' } }));
  });
}

describe('workspace share-token ownership checks', () => {
  it('refuses to mint a share token for a foreign session', async () => {
    mockConvexQuery.mockImplementation(async (fn: string) => {
      if (fn === 'api.sessions.get') {
        return { sessionId: 'sess-1', userId: 'other-user' };
      }
      return null;
    });

    const res = await request('POST', '/api/workspace/ws-1/share', {
      body: { sessionId: 'sess-1', role: 'editor' },
    });

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Session not found' });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('persists share tokens under the verified caller identity', async () => {
    mockConvexQuery.mockImplementation(async (fn: string) => {
      if (fn === 'api.sessions.get') {
        return { sessionId: 'sess-1', userId: 'user-1' };
      }
      return null;
    });
    mockConvexMutation.mockResolvedValue(undefined);

    const res = await request('POST', '/api/workspace/ws-1/share', {
      body: { sessionId: 'sess-1', role: 'editor', label: 'team edit' },
    });

    expect(res.status).toBe(200);
    expect(res.json.token).toBeTypeOf('string');
    expect(res.json.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(mockConvexMutation).toHaveBeenCalledWith(
      'api.shareTokens.create',
      expect.objectContaining({
        workspaceId: 'ws-1',
        sessionId: 'sess-1',
        createdBy: 'user-1',
        role: 'editor',
        label: 'team edit',
      }),
    );
  });

  it('refuses to revoke a token owned by another tenant', async () => {
    mockConvexQuery.mockImplementation(async (fn: string) => {
      if (fn === 'api.shareTokens.listByWorkspace') {
        return [{ tokenHash: 'token-123', sessionId: 'sess-1', createdBy: 'other-user' }];
      }
      if (fn === 'api.sessions.get') {
        return { sessionId: 'sess-1', userId: 'other-user' };
      }
      return null;
    });

    const res = await request('DELETE', '/api/workspace/ws-1/share/token-123');

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'token not found' });
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });

  it('allows the workspace owner to revoke an existing token', async () => {
    mockConvexQuery.mockImplementation(async (fn: string) => {
      if (fn === 'api.shareTokens.listByWorkspace') {
        return [{ tokenHash: 'token-123', sessionId: 'sess-1', createdBy: 'other-user' }];
      }
      if (fn === 'api.sessions.get') {
        return { sessionId: 'sess-1', userId: 'user-1' };
      }
      return null;
    });
    mockConvexMutation.mockResolvedValue(undefined);

    const res = await request('DELETE', '/api/workspace/ws-1/share/token-123');

    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true });
    expect(mockConvexMutation).toHaveBeenCalledWith('api.shareTokens.revoke', {
      tokenHash: 'token-123',
    });
  });
});
