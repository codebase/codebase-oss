/**
 * Sessions routes — ownership scoping.
 *
 * These routes were once unauthenticated and took userId from the request,
 * letting anyone read, write, or delete any user's sessions (LH-08 / IDOR).
 * The fix on this branch is stricter than naming-then-proving a userId:
 * identity comes ONLY from the verified caller (req.auth.sub via
 * requireAuthOrSession) — a client-supplied userId in body or query is
 * ignored outright, so there is nothing to spoof.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import express from 'express';

// Verified identity injected per-test; null → middleware rejects.
let authedUser: string | null = null;

vi.mock('../routes/oauth.js', () => ({
  requireScope: () => (_req: any, _res: any, next: any) => next(),
  requireAuthOrSession: (req: any, res: any, next: any) => {
    if (!authedUser) return res.status(401).json({ error: 'unauthenticated' });
    req.auth = { sub: authedUser, scopes: ['sessions'], client_id: 'test' };
    next();
  },
  // routes/sessions.js also imports these for the session-owner guard.
  getSessionExternalId: async () => authedUser,
  verifyJWT: () => (authedUser ? { sub: authedUser } : null),
}));

const saveSession = vi.fn(async (s: any) => ({ $id: 'row1', sessionId: s.sessionId, name: s.name }));
const getUserSessions = vi.fn(async () => []);
const getSessionRow = vi.fn(async () => null);
const deleteSessionRow = vi.fn(async () => true);
const updateSessionBuildLog = vi.fn(async () => true);

vi.mock('../services/sessionService.js', () => ({
  saveSession: (...a: any[]) => saveSession(...a),
  getUserSessions: (...a: any[]) => getUserSessions(...a),
  getSession: (...a: any[]) => getSessionRow(...a),
  deleteSession: (...a: any[]) => deleteSessionRow(...a),
  updateSessionBuildLog: (...a: any[]) => updateSessionBuildLog(...a),
}));

vi.mock('../services/projectService.js', () => ({
  projectService: {
    baseOutputDir: '/tmp/projects',
    getProjectById: vi.fn(() => null),
    toRelativePath: vi.fn((p: any) => p),
  },
}));

import sessionRoutes from '../routes/sessions.js';

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use(sessionRoutes);
  return app;
}

async function request(
  app: express.Express,
  method: string,
  path: string,
  opts: { body?: any } = {},
) {
  return new Promise<{ status: number; body: any }>((resolve) => {
    const server = app.listen(0, '127.0.0.1', async () => {
      const addr = server.address() as any;
      try {
        const res = await fetch(`http://localhost:${addr.port}${path}`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        });
        resolve({ status: res.status, body: await res.json().catch(() => ({})) });
      } finally {
        server.close();
      }
    });
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  authedUser = null;
});

describe('sessions ownership scoping', () => {
  it('rejects every route for unauthenticated callers, even ones naming a userId', async () => {
    for (const [method, path, body] of [
      ['GET', '/sessions?userId=victim', undefined],
      ['GET', '/sessions/s1?userId=victim', undefined],
      ['POST', '/sessions/save', { userId: 'victim', sessionId: 's1' }],
      ['PUT', '/sessions/s1/build-log', { userId: 'victim', buildLogEntries: [] }],
      ['DELETE', '/sessions/s1', { userId: 'victim' }],
    ] as const) {
      const res = await request(createTestApp(), method, path, { body });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    expect(saveSession).not.toHaveBeenCalled();
    expect(deleteSessionRow).not.toHaveBeenCalled();
    expect(updateSessionBuildLog).not.toHaveBeenCalled();
  });

  it('saves under the VERIFIED identity, ignoring a spoofed body userId', async () => {
    authedUser = 'attacker';
    const res = await request(createTestApp(), 'POST', '/sessions/save', {
      body: { userId: 'victim', sessionId: 's1' },
    });
    expect(res.status).toBe(200);
    expect(saveSession).toHaveBeenCalledTimes(1);
    // The IDOR shape: body said "victim" — the row must key to the caller.
    expect(saveSession.mock.calls[0][0].userId).toBe('attacker');
  });

  it('lists only the verified caller’s sessions, ignoring ?userId=', async () => {
    authedUser = 'alice';
    const res = await request(createTestApp(), 'GET', '/sessions?userId=victim');
    expect(res.status).toBe(200);
    expect(getUserSessions).toHaveBeenCalledWith('alice');
  });

  it('persists a bounded build log under the verified identity only', async () => {
    authedUser = 'alice';
    const entries = Array.from({ length: 510 }, (_, index) => ({ index }));
    const res = await request(createTestApp(), 'PUT', '/sessions/s1/build-log', {
      body: {
        userId: 'victim',
        buildLogEntries: entries,
        toolExecutionLog: [{ tool: 'write_file' }],
      },
    });

    expect(res.status).toBe(200);
    expect(updateSessionBuildLog).toHaveBeenCalledWith('alice', 's1', {
      buildLogEntries: entries.slice(-500),
      toolExecutionLog: [{ tool: 'write_file' }],
    });
  });

  it('returns 404 when the verified caller cannot update the session', async () => {
    authedUser = 'alice';
    updateSessionBuildLog.mockResolvedValueOnce(false);

    const res = await request(createTestApp(), 'PUT', '/sessions/missing/build-log', {
      body: { buildLogEntries: [], toolExecutionLog: [] },
    });

    expect(res.status).toBe(404);
  });
});
