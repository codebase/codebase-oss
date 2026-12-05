/**
 * The capability probe and the platform-error tagging behind "a broken app
 * backend can't fail a build". Control mode is selected before the module
 * loads because the TrailBase config is resolved once at import.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const saved = {
  mode: process.env.TRAILBASE_MODE,
  base: process.env.TRAILBASE_CONTROL_BASE_URL,
  secret: process.env.CONTROL_PLANE_SECRET,
};

let orchestrator: any;
let capability: any;
const fetchMock = vi.fn();

function response(status: number, body: unknown = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
  };
}

beforeAll(async () => {
  process.env.TRAILBASE_MODE = 'control';
  process.env.TRAILBASE_CONTROL_BASE_URL = 'http://trailbase-test:9000';
  process.env.CONTROL_PLANE_SECRET = 'secret';
  vi.resetModules();
  vi.doMock('../lib/redis.js', () => ({
    getRedisClient: () => ({ get: async () => null, set: async () => 'OK', del: async () => 1 }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  orchestrator = await import('../lib/trailbaseOrchestrator.js');
  capability = await import('../lib/backendCapability.js');
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.doUnmock('../lib/redis.js');
  for (const [key, name] of [['mode', 'TRAILBASE_MODE'], ['base', 'TRAILBASE_CONTROL_BASE_URL'], ['secret', 'CONTROL_PLANE_SECRET']] as const) {
    if (saved[key] === undefined) delete process.env[name];
    else process.env[name] = saved[key];
  }
});

beforeEach(() => {
  fetchMock.mockReset();
});

const STATUS = { apps: [{ appId: 'live-app', port: 9101, uptime: 1000 }] };

describe('probeTrailbaseAdminRoute', () => {
  it('reports the backend unusable when the admin table route answers 404', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, STATUS))
      .mockResolvedValueOnce(response(404, ''));

    const verdict = await orchestrator.probeTrailbaseAdminRoute();

    expect(verdict.usable).toBe(false);
    expect(verdict.reason).toContain('404');
    expect(String(fetchMock.mock.calls[1][0])).toContain('/live-app/api/_admin/table');
  });

  it('accepts an auth refusal as proof the admin route exists', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, STATUS))
      .mockResolvedValueOnce(response(401, ''));
    await expect(orchestrator.probeTrailbaseAdminRoute()).resolves.toMatchObject({ usable: true });
  });

  it('reports a failing or unreachable control plane as unusable without throwing', async () => {
    fetchMock.mockResolvedValueOnce(response(503, ''));
    await expect(orchestrator.probeTrailbaseAdminRoute()).resolves.toMatchObject({ usable: false });

    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(orchestrator.probeTrailbaseAdminRoute()).resolves.toMatchObject({ usable: false });
  });
});

describe('createTable error classification', () => {
  const args = { appId: 'p1', name: 'recipes', columns: [{ name: 'title', type: 'text' }], read: 'public', write: 'public' };

  it('tags a 404 from the admin table route as a platform failure', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, { token: 't', csrfToken: 'c', exp: Date.now() / 1000 + 3600 }))
      .mockResolvedValueOnce(response(404, ''));

    const err = await orchestrator.createTable(args).catch((e: Error) => e);

    expect(err.message).toBe('create table failed (404): ');
    expect(capability.isBackendPlatformFailure(err)).toBe(true);
  });

  it('keeps a 400 schema rejection as a model-argument error', async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, { token: 't', csrfToken: 'c', exp: Date.now() / 1000 + 3600 }))
      .mockResolvedValueOnce(response(400, 'duplicate column name'));

    const err = await orchestrator.createTable(args).catch((e: Error) => e);

    expect(capability.isBackendPlatformFailure(err)).toBe(false);
  });
});
