/**
 * ownsProject() middleware contract.
 *
 * The audit's biggest cross-user risk class: routes that took a
 * projectId from the URL and trusted it. ownsProject() looks the
 * project up, compares its userId to req.auth.sub, and returns 404
 * (not 403) on mismatch so we don't leak which projectIds exist
 * under other accounts.
 *
 * If any of these tests start failing, a future refactor has either
 * disabled the gate or downgraded it to a 403 ID-enumeration leak.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetProject = vi.fn();
vi.mock('../services/projectService.js', () => ({
  projectService: {
    getProject: (...args: any[]) => mockGetProject(...args),
  },
}));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
  withRequestContext: <T>(_ctx: unknown, fn: () => T): T => fn(),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(),
  isConvexAvailable: () => false,
}));
vi.mock('../../convex/_generated/api.js', () => ({
  api: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
  internal: new Proxy({}, { get: () => new Proxy({}, { get: () => null }) }),
}));

import { ownsProject } from '../routes/oauth.js';

function mkReq(projectId: string | undefined, sub: string | undefined): any {
  return {
    params: projectId ? { projectId } : {},
    auth: sub ? { sub, scopes: ['*'], client_id: 'session' } : undefined,
    headers: {},
  };
}
function mkRes() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(c: number) { this.statusCode = c; return this; },
    json(b: unknown) { this.body = b; return this; },
  };
  return res;
}

beforeEach(() => {
  mockGetProject.mockReset();
});

describe('ownsProject() — input validation', () => {
  it('400s when projectId is missing from params', async () => {
    const mw = ownsProject();
    const res = mkRes();
    let nextCalled = false;
    await mw(mkReq(undefined, 'alice@example.com'), res, () => { nextCalled = true; });
    expect(res.statusCode).toBe(400);
    expect(nextCalled).toBe(false);
    expect(mockGetProject).not.toHaveBeenCalled();
  });
});

describe('ownsProject() — ID-enumeration defense', () => {
  it('404s (not 403) when project belongs to a different user', async () => {
    mockGetProject.mockResolvedValue({ _id: 'p1', userId: 'victim@example.com' });
    const mw = ownsProject();
    const req = mkReq('p1', 'attacker@example.com');
    const res = mkRes();
    let nextCalled = false;
    await mw(req, res, () => { nextCalled = true; });
    expect(res.statusCode).toBe(404);
    expect(nextCalled).toBe(false);
    expect(req.project).toBeUndefined();
  });

  it('404s when the project does not exist', async () => {
    mockGetProject.mockResolvedValue(null);
    const mw = ownsProject();
    const res = mkRes();
    let nextCalled = false;
    await mw(mkReq('does-not-exist', 'alice@example.com'), res, () => { nextCalled = true; });
    expect(res.statusCode).toBe(404);
    expect(nextCalled).toBe(false);
  });

  it('uses the same 404 shape for both not-found and not-yours (no leak)', async () => {
    const mw = ownsProject();
    mockGetProject.mockResolvedValueOnce(null);
    const r1 = mkRes();
    await mw(mkReq('x', 'a@example.com'), r1, () => {});
    mockGetProject.mockResolvedValueOnce({ _id: 'p1', userId: 'someone-else' });
    const r2 = mkRes();
    await mw(mkReq('p1', 'a@example.com'), r2, () => {});
    expect(r1.statusCode).toBe(r2.statusCode);
    expect(r1.statusCode).toBe(404);
  });
});

describe('ownsProject() — happy path', () => {
  it('calls next() and stashes the project on req when caller owns it', async () => {
    const proj = { _id: 'p42', userId: 'alice@example.com', name: 'Demo' };
    mockGetProject.mockResolvedValue(proj);
    const mw = ownsProject();
    const req = mkReq('p42', 'alice@example.com');
    const res = mkRes();
    let nextCalled = false;
    await mw(req, res, () => { nextCalled = true; });
    expect(nextCalled).toBe(true);
    expect(req.project).toEqual(proj);
    expect(res.statusCode).toBe(200);
  });

  it('denies projects with a falsy userId (unowned rows are not accessible)', async () => {
    // Fail closed: nobody can prove ownership of an unowned project, so it
    // must not be readable cross-tenant. Anon projects carry a truthy
    // `anon_*` id and are unaffected.
    mockGetProject.mockResolvedValue({ _id: 'p-legacy', userId: undefined });
    const mw = ownsProject();
    const res = mkRes();
    let nextCalled = false;
    await mw(mkReq('p-legacy', 'alice@example.com'), res, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(res.statusCode).toBe(404);
  });
});

describe('ownsProject() — failure modes', () => {
  it('500s when the project lookup throws', async () => {
    mockGetProject.mockRejectedValue(new Error('convex down'));
    const mw = ownsProject();
    const res = mkRes();
    let nextCalled = false;
    await mw(mkReq('p1', 'alice@example.com'), res, () => { nextCalled = true; });
    expect(res.statusCode).toBe(500);
    expect(nextCalled).toBe(false);
  });

  it('does not stash req.project on mismatch', async () => {
    mockGetProject.mockResolvedValue({ _id: 'p1', userId: 'victim@example.com' });
    const mw = ownsProject();
    const req = mkReq('p1', 'attacker@example.com');
    await mw(req, mkRes(), () => {});
    expect(req.project).toBeUndefined();
  });
});
