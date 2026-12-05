/**
 * Auth-gate regression suite.
 *
 * Codifies the "this route must 401 without a Bearer/cookie" contract
 * for every endpoint I added requireAuthOrSession to in the post-audit
 * pass. The tests are deliberately shallow — they don't exercise the
 * happy path (which would need a real session) but they DO catch the
 * regression class where a future refactor accidentally drops the
 * middleware off a route.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';

// Mock Convex so route modules import cleanly without a live backend.
const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
  isConvexAvailable: () => true,
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: (_, k) => `api.${String(k)}` }) }),
  internal: new Proxy({}, { get: () => new Proxy({}, { get: (_, k) => `internal.${String(k)}` }) }),
}));
vi.mock('../lib/sentry.js', () => ({
  captureError: vi.fn(),
  sentryRequestMiddleware: (_req: any, _res: any, next: any) => next(),
  sentryErrorHandler: () => (_err: any, _req: any, _res: any, next: any) => next(),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T>(_ctx: unknown, fn: () => T): T => fn(),
}));
// Rate-limit middleware shouldn't fire during unit tests.
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_req: any, _res: any, next: any) => next(),
}));

async function makeApp(routerImport: () => Promise<any>) {
  const app = express();
  app.use(express.json());
  const mod = await routerImport();
  app.use(mod.default || mod);
  return app;
}

async function probe(app: express.Express, method: string, path: string, body?: unknown) {
  return new Promise<{ status: number; text: string }>((resolve) => {
    const handler = (app as any).handle.bind(app);
    const req: any = {
      method,
      url: path,
      originalUrl: path,
      headers: { 'content-type': 'application/json' },
      query: {},
      params: {},
      body,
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
        resolve({ status: this.statusCode, text: out + this._chunks.join('') });
      },
      send(chunk?: any) { this.end(chunk); },
      json(obj: unknown) { this.setHeader('content-type', 'application/json'); this.end(JSON.stringify(obj)); },
      write(chunk: any) { this._chunks.push(Buffer.from(String(chunk))); return true; },
      headersSent: false,
      writableEnded: false,
      on() { /* no-op */ },
    };
    handler(req, res, () => resolve({ status: 404, text: 'no route' }));
  });
}

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
});

describe('credentials route — auth gate', () => {
  it('GET /api/credentials → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/credentials.js'));
    const res = await probe(app, 'GET', '/api/credentials');
    expect(res.status).toBe(401);
  });
  it('POST /api/credentials → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/credentials.js'));
    const res = await probe(app, 'POST', '/api/credentials', {
      integrationSlug: 'vercel',
      plaintext: 'secret',
      label: 'Production deploy token',
    });
    expect(res.status).toBe(401);
  });
  it('GET /api/credentials/:slug → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/credentials.js'));
    const res = await probe(app, 'GET', '/api/credentials/foo');
    expect(res.status).toBe(401);
  });
  it('DELETE /api/credentials/:slug → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/credentials.js'));
    const res = await probe(app, 'DELETE', '/api/credentials/foo');
    expect(res.status).toBe(401);
  });
});

describe('uploads route — auth gate', () => {
  it('POST /upload → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/uploads.js'));
    const res = await probe(app, 'POST', '/upload');
    expect(res.status).toBe(401);
  });
});

describe('account-settings route — auth gate', () => {
  it('POST /api/settings/profile → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/accountSettings.js'));
    const res = await probe(app, 'POST', '/api/settings/profile', { name: 'x' });
    expect(res.status).toBe(401);
  });
  it('POST /api/settings/preferences → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/accountSettings.js'));
    const res = await probe(app, 'POST', '/api/settings/preferences', {});
    expect(res.status).toBe(401);
  });

  it('GET /api/settings/usage-queue → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/accountSettings.js'));
    const res = await probe(app, 'GET', '/api/settings/usage-queue');
    expect(res.status).toBe(401);
  });
});

describe('domains route — auth gate', () => {
  it('GET /api/domains → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/domains.js'));
    const res = await probe(app, 'GET', '/api/domains');
    expect(res.status).toBe(401);
  });

  it('GET /api/domains/:projectId → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/domains.js'));
    const res = await probe(app, 'GET', '/api/domains/x');
    expect(res.status).toBe(401);
  });
});

describe('projects route — auth gate', () => {
  it('GET /projects → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/projects.js'));
    const res = await probe(app, 'GET', '/projects');
    expect(res.status).toBe(401);
  });
});

describe('enhancePrompt — auth gate', () => {
  it('POST /api/enhance-prompt → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/enhancePrompt.js'));
    const res = await probe(app, 'POST', '/api/enhance-prompt', { prompt: 'hello world' });
    expect(res.status).toBe(401);
  });
});

describe('workspace share routes — auth gate', () => {
  it('POST /api/workspace/:id/share → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/workspace.js'));
    const res = await probe(app, 'POST', '/api/workspace/ws-1/share', {
      sessionId: 'sess-1',
      role: 'editor',
    });
    expect(res.status).toBe(401);
  });

  it('DELETE /api/workspace/:id/share/:tokenHash → 401 without auth', async () => {
    const app = await makeApp(() => import('../routes/workspace.js'));
    const res = await probe(app, 'DELETE', '/api/workspace/ws-1/share/token-123');
    expect(res.status).toBe(401);
  });
});
