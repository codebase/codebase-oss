/**
 * ALLOW_ANONYMOUS_EXPORT reachability.
 *
 * The flag was written so scaffold work could pull the generated project off a
 * dev deployment, where every tester is anonymous. It never worked: the
 * exemption sat third in the export route's middleware chain, behind
 * requireAuthOrSession (401s a caller with no token) and ownsProject (404s one
 * with no matching userId), so it could not fire for the only case it existed
 * for.
 *
 * Three of the four cases below are negative controls. A test that only proves
 * the happy path would pass just as happily against a route with no auth at
 * all — the point is that the bypass stays narrow: production untouched, flag
 * off means normal rules, and another user's project is still refused.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';

const getProject = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  isConvexAvailable: () => true,
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: (_, k) => `api.${String(k)}` }) }),
  internal: new Proxy({}, { get: () => new Proxy({}, { get: (_, k) => `internal.${String(k)}` }) }),
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T>(_ctx: unknown, fn: () => T): T => fn(),
}));
vi.mock('../lib/sentry.js', () => ({
  captureError: vi.fn(),
  sentryRequestMiddleware: (_r: any, _s: any, next: any) => next(),
  sentryErrorHandler: () => (_e: any, _r: any, _s: any, next: any) => next(),
}));
vi.mock('../middleware/rateLimit.js', () => ({
  rateLimit: () => (_r: any, _s: any, next: any) => next(),
}));
vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: (...a: any[]) => getProject(...a) },
}));
vi.mock('../services/projectExportService.js', () => ({
  appendProjectSource: vi.fn(async () => {}),
}));
// Stand-in archiver: ends the response so a permitted export is observable as
// a 200 without touching the filesystem.
vi.mock('archiver', () => ({
  default: () => {
    let target: any = null;
    return {
      on: () => {},
      pipe: (r: any) => { target = r; },
      finalize: async () => { target?.end('ZIP'); },
    };
  },
}));

async function exportStatus(opts: { prod: boolean; allowFlag: boolean; owner: string | null }) {
  vi.resetModules();
  vi.doMock('../lib/env.js', () => ({
    env: {},
    isProd: opts.prod,
    flag: (name: string) => (name === 'ALLOW_ANONYMOUS_EXPORT' ? opts.allowFlag : false),
  }));
  getProject.mockResolvedValue({
    projectId: 'p1', userId: opts.owner, path: '/tmp/p1', fullName: 'game',
  });

  const mod: any = await import('../routes/projects.js');
  const app = express();
  app.use(express.json());
  app.use(mod.default || mod);

  return new Promise<number>((resolve) => {
    const req: any = {
      method: 'GET',
      url: '/project/p1/export',
      originalUrl: '/project/p1/export',
      headers: {},
      query: {},
      params: {},
      get(n: string) { return this.headers[n.toLowerCase()]; },
      app,
      socket: { remoteAddress: '127.0.0.1' },
    };
    const res: any = {
      statusCode: 200,
      headers: {} as Record<string, string>,
      setHeader(k: string, v: string) { this.headers[k] = v; },
      getHeader(k: string) { return this.headers[k]; },
      status(c: number) { this.statusCode = c; return this; },
      end() { resolve(this.statusCode); },
      send() { this.end(); },
      json() { this.end(); },
      write() { return true; },
      on() {},
      headersSent: false,
      writableEnded: false,
    };
    (app as any).handle(req, res, () => resolve(404));
  });
}

beforeEach(() => { getProject.mockReset(); });
afterEach(() => { vi.doUnmock('../lib/env.js'); });

describe('anonymous project export', () => {
  it('lets an anonymous caller export an anonymous project on a dev deployment', async () => {
    expect(await exportStatus({ prod: false, allowFlag: true, owner: 'anon_9f2c1a4b' })).toBe(200);
  });

  it('refuses when the flag is off, even on dev', async () => {
    expect(await exportStatus({ prod: false, allowFlag: true, owner: 'anon_9f2c1a4b' })).toBe(200);
    expect(await exportStatus({ prod: false, allowFlag: false, owner: 'anon_9f2c1a4b' })).toBe(401);
  });

  it('refuses in production however the flag is set', async () => {
    expect(await exportStatus({ prod: true, allowFlag: true, owner: 'anon_9f2c1a4b' })).toBe(401);
  });

  it('refuses a signed-in user\'s project — the bypass is for anonymous ones only', async () => {
    expect(await exportStatus({ prod: false, allowFlag: true, owner: 'user_realperson' })).toBe(401);
  });
});
