import { beforeEach, describe, expect, it, vi } from 'vitest';

// Controllable mock state.
const state: any = {
  project: null as any,          // what projectService.getProject returns
  sessionExternalId: null as any, // what getSessionExternalId returns
  authSub: null as any,           // when set, runAuth "succeeds" with this sub
  authEmail: null as any,
  pref: { notifyBuildComplete: undefined, email: undefined } as any,
  emailEnabled: false,
};

vi.mock('../services/projectService.js', () => ({
  projectService: { getProject: vi.fn(async () => state.project) },
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: vi.fn(async () => ({
    notifyBuildComplete: state.pref.notifyBuildComplete,
    email: state.pref.email,
  })),
  convexMutation: vi.fn(async () => ({ ok: true })),
}));

vi.mock('../services/mailerService.js', () => ({
  isEmailEnabled: () => state.emailEnabled,
}));

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  // runAuth calls this: succeed (call next) only when authSub is set.
  requireAuthOrSession: async (req: any, _res: any, next: any) => {
    if (state.authSub) { req.auth = { sub: state.authSub, email: state.authEmail }; next(); }
    // else: leave unauthenticated (runAuth sees ok=false); emulate 401 sent.
    else { _res.status(401).json({ error: 'missing_auth' }); }
  },
  getSessionExternalId: async () => state.sessionExternalId,
}));

const internalMock = { internal: { buildNotify: { getNotifyTargets: 'q', setPref: 'm' } } };
vi.mock('../../convex/_generated/api.js', () => internalMock);
vi.mock('/convex/_generated/api.js', () => internalMock);

const { default: router } = await import('../routes/push.js');

function handler(pathIncludes: string, method: 'get' | 'post') {
  const layer = (router as any).stack.find((e: any) => {
    const p = e.route?.path;
    const paths = Array.isArray(p) ? p : [p];
    return paths.some((x: string) => String(x).includes(pathIncludes)) && e.route?.methods?.[method];
  });
  if (!layer) throw new Error(`route not found: ${method} ${pathIncludes}`);
  const stack = layer.route.stack;
  return stack[stack.length - 1].handle;
}

function mkReq(over: any = {}) {
  return { headers: {}, body: {}, query: {}, ...over };
}
function mkRes() {
  const res: any = { statusCode: 200, body: undefined,
    status(c: number) { this.statusCode = c; return this; },
    json(p: any) { this.body = p; return this; } };
  return res;
}

beforeEach(() => {
  state.project = null; state.sessionExternalId = null; state.authSub = null;
  state.authEmail = null; state.pref = { notifyBuildComplete: undefined, email: undefined };
  state.emailEnabled = false;
});

describe('GET /push/config', () => {
  it('signed-in owner: returns pref + hasEmail but NEVER the raw email', async () => {
    state.authSub = 'user_1'; state.authEmail = 'me@x.com';
    state.pref = { notifyBuildComplete: true, email: 'me@x.com' };
    const req = mkReq({ query: {} }); const res = mkRes();
    await handler('/push/config', 'get')(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.notifyBuildComplete).toBe(true);
    expect(res.body).not.toHaveProperty('email');   // redaction
    expect(res.body.hasEmail).toBe(true);
  });

  it('anon owner WITH matching session: authorized, still no raw email', async () => {
    state.project = { userId: 'anon_abc' };
    state.sessionExternalId = 'anon_abc';
    state.pref = { notifyBuildComplete: true, email: 'anon@x.com' };
    const req = mkReq({ query: { projectId: 'p1' } }); const res = mkRes();
    await handler('/push/config', 'get')(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toHaveProperty('email');
    expect(res.body.hasEmail).toBe(true);
  });

  it('anon project id WITHOUT capability (no/mismatched session): 404, no disclosure', async () => {
    state.project = { userId: 'anon_abc' };
    state.sessionExternalId = 'anon_someone_else';
    state.pref = { notifyBuildComplete: true, email: 'victim@x.com' };
    const req = mkReq({ query: { projectId: 'p1' } }); const res = mkRes();
    await handler('/push/config', 'get')(req, res);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toHaveProperty('email');
  });

  it('wrong signed-in user on a real-user project: 404', async () => {
    state.project = { userId: 'user_owner' };
    state.authSub = 'user_attacker';
    const req = mkReq({ query: { projectId: 'p1' } }); const res = mkRes();
    await handler('/push/config', 'get')(req, res);
    expect(res.statusCode).toBe(404);
  });
});

describe('POST /push/build-pref', () => {
  it('anon owner WITH session can set their pref', async () => {
    state.project = { userId: 'anon_abc' };
    state.sessionExternalId = 'anon_abc';
    const req = mkReq({ body: { projectId: 'p1', enabled: true, email: 'me@x.com' } });
    const res = mkRes();
    await handler('/push/build-pref', 'post')(req, res);
    expect(res.statusCode).toBe(200);
    expect(res.body.notifyBuildComplete).toBe(true);
  });

  it('anon project id WITHOUT session cannot redirect notifications', async () => {
    state.project = { userId: 'anon_abc' };
    state.sessionExternalId = null; // URL possessor, no ownership
    const req = mkReq({ body: { projectId: 'p1', enabled: true, email: 'attacker@x.com' } });
    const res = mkRes();
    await handler('/push/build-pref', 'post')(req, res);
    expect(res.statusCode).toBe(404);
  });

  it('rejects an invalid email', async () => {
    state.project = { userId: 'anon_abc' };
    state.sessionExternalId = 'anon_abc';
    const req = mkReq({ body: { projectId: 'p1', enabled: true, email: 'not-an-email' } });
    const res = mkRes();
    await handler('/push/build-pref', 'post')(req, res);
    expect(res.statusCode).toBe(400);
  });
});
