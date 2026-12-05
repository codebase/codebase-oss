import { beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';

const mockConvexQuery = vi.fn();
const mockGetSession = vi.fn();
const mockRestoreSession = vi.fn();
const mockCreateJwt = vi.fn(() => 'attach.jwt.token');

vi.mock('../middleware/apiKeyAuth.js', () => ({
  requireApiKey: (opts: { scopes?: string[] } = {}) => (req: any, res: any, next: any) => {
    const key = req.headers['x-api-key'];
    const requiredScopes = opts.scopes || [];
    const records: Record<string, { userId: string; scopes: string[] }> = {
      'owner-key': { userId: 'owner-user', scopes: ['chat:read'] },
      'other-key': { userId: 'other-user', scopes: ['chat:read'] },
      'admin-key': { userId: 'admin-user', scopes: ['admin:*'] },
      'limited-key': { userId: 'owner-user', scopes: [] },
    };
    const record = records[String(key)];
    if (!record) {
      return res.status(401).json({ error: 'API key required' });
    }
    const granted = new Set(record.scopes);
    const hasAdmin = granted.has('admin:*');
    for (const scope of requiredScopes) {
      if (!hasAdmin && !granted.has(scope)) {
        return res.status(403).json({ error: `Missing required scope: ${scope}` });
      }
    }
    req.userId = record.userId;
    req.apiKey = { scopes: record.scopes };
    return next();
  },
}));

vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

vi.mock('../agent/sessionManager.js', () => ({
  getSession: (...args: any[]) => mockGetSession(...args),
  restoreSession: (...args: any[]) => mockRestoreSession(...args),
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  createJWT: (...args: any[]) => mockCreateJwt(...args),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

// The sessions route lazily loads the Convex generated API via a computed dynamic import
// (`import([...].join('/'))`) which Vitest cannot intercept by static analysis.
// Vitest resolves that import (from routes/v1/sessions.js) to the absolute path
// /convex/_generated/api.js — mock that path so getConvexApi() succeeds in unit tests.
// sessions is internal-only (see convexSensitiveInternal).
vi.mock('/convex/_generated/api.js', () => ({
  api: {},
  internal: {
    sessions: {
      get: 'sessions:get',
      listByUser: 'sessions:listByUser',
    },
  },
}));

import sessionsRoutes from '../routes/v1/sessions.js';
// @ts-expect-error JS module without types
import { getSpec } from '../lib/openapi.js';

const app = express();
app.use(express.json());
app.use(sessionsRoutes);

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockGetSession.mockReset();
  mockRestoreSession.mockReset();
  mockCreateJwt.mockClear();
  mockCreateJwt.mockReturnValue('attach.jwt.token');
});

async function request(
  path: string,
  apiKey?: string,
  options: { method?: string } = {},
) {
  return new Promise<{ status: number; json: any }>((resolve) => {
    const handler = (app as any).handle.bind(app);
    const parsed = new URL(`http://localhost${path}`);
    const query = Object.fromEntries(parsed.searchParams.entries());
    const req: any = {
      method: options.method || 'GET',
      url: parsed.pathname + parsed.search,
      originalUrl: parsed.pathname + parsed.search,
      headers: { host: 'localhost:3001', ...(apiKey ? { 'x-api-key': apiKey } : {}) },
      query,
      params: {},
      body: {},
      get(name: string) { return (this.headers as any)[name.toLowerCase()]; },
      app,
      socket: { remoteAddress: '127.0.0.1' },
      secure: false,
    };
    const res: any = {
      statusCode: 200,
      headers: {},
      _chunks: [] as Buffer[],
      setHeader(k: string, v: string) { this.headers[k] = v; },
      getHeader(k: string) { return this.headers[k]; },
      status(c: number) { this.statusCode = c; return this; },
      end(chunk?: any) {
        const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk ?? '');
        const extra = this._chunks.map((part: Buffer) => part.toString('utf8')).join('');
        try {
          resolve({ status: this.statusCode, json: JSON.parse(text || extra || '{}') });
        } catch {
          resolve({ status: this.statusCode, json: { text: text || extra } });
        }
      },
      send(chunk?: any) { this.end(chunk); },
      json(obj: unknown) {
        this.setHeader('content-type', 'application/json');
        this.end(JSON.stringify(obj));
      },
      write(chunk: any) {
        this._chunks.push(Buffer.from(String(chunk)));
        return true;
      },
      headersSent: false,
      writableEnded: false,
      on() { /* no-op */ },
    };
    handler(req, res, () => resolve({ status: 404, json: { error: 'no route' } }));
  });
}

describe('v1 sessions transcript endpoint', () => {
  it('returns paginated durable messages for the owning API key', async () => {
    mockConvexQuery.mockResolvedValue({
      sessionId: 'sess-1',
      userId: 'owner-user',
      messages: [
        { role: 'system', content: 'You are Codebase.' },
        { role: 'user', content: 'Build a landing page.' },
        { role: 'assistant', content: 'Working on it.' },
      ],
    });

    const res = await request('/api/v1/sessions/sess-1/messages?limit=1&offset=1', 'owner-key');

    expect(res.status).toBe(200);
    expect(res.json).toEqual({
      sessionId: 'sess-1',
      messages: [{ role: 'user', content: 'Build a landing page.' }],
      total: 3,
      limit: 1,
      offset: 1,
    });
  });

  it('hides transcripts from non-owners', async () => {
    mockConvexQuery.mockResolvedValue({
      sessionId: 'sess-2',
      userId: 'owner-user',
      messages: [{ role: 'user', content: 'secret' }],
    });

    const res = await request('/api/v1/sessions/sess-2/messages', 'other-key');

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Session not found' });
  });

  it('allows admin API keys to inspect any transcript', async () => {
    mockConvexQuery.mockResolvedValue({
      sessionId: 'sess-3',
      userId: 'owner-user',
      messages: [{ role: 'assistant', content: 'admin-visible' }],
    });

    const res = await request('/api/v1/sessions/sess-3/messages', 'admin-key');

    expect(res.status).toBe(200);
    expect(res.json.messages).toEqual([{ role: 'assistant', content: 'admin-visible' }]);
  });

  it('documents the transcript endpoint in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/sessions/{sessionId}/messages']?.get;

    expect(operation).toBeTruthy();
    expect(operation.summary).toBe('Get durable session transcript');
    expect(operation.parameters.map((param: { name: string }) => param.name)).toEqual([
      'sessionId',
      'limit',
      'offset',
    ]);
  });
});

describe('v1 sessions attach endpoint', () => {
  it('returns the canonical session snapshot plus websocket attach metadata', async () => {
    mockGetSession.mockReturnValue({
      sessionId: 'sess-attach',
      userId: 'owner-user',
      projectId: 'proj-1',
      projectDir: '/tmp/proj-1',
      model: 'gpt-oss-120b',
      state: 'idle',
      qaHistory: [{ question: 'Q1', answer: 'A1' }],
      chatHistory: [{ role: 'user', content: 'Continue the build' }],
      currentPlan: '## Plan',
      buildLedger: [{ turn: 1, status: 'success' }],
      published: true,
    });
    mockConvexQuery.mockResolvedValue({
      buildLogEntries: [{ message: 'Build completed' }],
      toolExecutionLog: [{ tool: 'write_file', status: 'success' }],
    });

    const res = await request('/api/v1/sessions/sess-attach/attach', 'owner-key', { method: 'POST' });

    expect(res.status).toBe(200);
    expect(res.json.session).toMatchObject({
      sessionId: 'sess-attach',
      projectId: 'proj-1',
      model: 'gpt-oss-120b',
      state: 'idle',
      buildCompleted: true,
      buildRunning: false,
      buildInterrupted: false,
      published: true,
      buildLogEntries: [{ message: 'Build completed' }],
      toolExecutionLog: [{ tool: 'write_file', status: 'success' }],
    });
    expect(res.json.websocket).toMatchObject({
      authorization: {
        type: 'Bearer',
        token: 'attach.jwt.token',
        expiresInSeconds: 300,
        websocketSubprotocolPrefix: 'bearer.',
      },
      sessionRestore: {
        type: 'sessionRestore',
        sessionId: 'sess-attach',
      },
    });
    expect(res.json.websocket.url).toBe('ws://localhost:3001/ws?session=sess-attach');
    expect(mockCreateJwt).toHaveBeenCalledWith({
      sub: 'owner-user',
      scopes: ['chat:read'],
      client_id: 'session-attach',
      sessionId: 'sess-attach',
    }, 300);
  });

  it('restores persisted sessions and preserves interrupted-build state', async () => {
    mockGetSession.mockReturnValue(null);
    mockRestoreSession.mockResolvedValue({
      entry: {
        sessionId: 'sess-restored',
        userId: 'owner-user',
        projectId: 'proj-2',
        projectDir: '/tmp/proj-2',
        model: 'gpt-oss-20b',
        state: 'idle',
        qaHistory: [],
        chatHistory: [],
        currentPlan: null,
        buildLedger: [],
        published: false,
      },
      metadata: {
        buildLogEntries: [{ message: 'Rehydrate build log' }],
        toolExecutionLog: [{ tool: 'edit_file', status: 'success' }],
        metadata: { status: 'created' },
      },
      buildInterrupted: true,
    });

    const res = await request('/api/v1/sessions/sess-restored/attach', 'owner-key', { method: 'POST' });

    expect(res.status).toBe(200);
    expect(res.json.session.buildInterrupted).toBe(true);
    expect(res.json.session.buildCompleted).toBe(false);
    expect(res.json.session.buildLogEntries).toEqual([{ message: 'Rehydrate build log' }]);
    expect(res.json.session.toolExecutionLog).toEqual([{ tool: 'edit_file', status: 'success' }]);
  });

  it('hides attached sessions from non-owners', async () => {
    mockGetSession.mockReturnValue({
      sessionId: 'sess-private',
      userId: 'owner-user',
      projectId: 'proj-9',
      state: 'idle',
    });

    const res = await request('/api/v1/sessions/sess-private/attach', 'other-key', { method: 'POST' });

    expect(res.status).toBe(404);
    expect(res.json).toEqual({ error: 'Session not found' });
  });

  it('requires the chat:read scope for attach', async () => {
    const res = await request('/api/v1/sessions/sess-attach/attach', 'limited-key', { method: 'POST' });

    expect(res.status).toBe(403);
    expect(res.json).toEqual({ error: 'Missing required scope: chat:read' });
  });

  it('documents the attach endpoint in OpenAPI', () => {
    const spec = getSpec() as { paths: Record<string, any> };
    const operation = spec.paths['/api/v1/sessions/{sessionId}/attach']?.post;

    expect(operation).toBeTruthy();
    expect(operation.summary).toBe('Attach to an active session');
    expect(operation.parameters.map((param: { name: string }) => param.name)).toEqual(['sessionId']);
  });
});
