/**
 * Every session-bound WebSocket message re-checks that the connection owns
 * the live session, and a restore that is refused, fails or loses a race
 * never lets the connection carry on against someone else's session.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const mocks = vi.hoisted(() => ({
  live: new Map<string, any>(),
  restoreSession: vi.fn(async () => null),
  createSession: vi.fn(async () => { throw new Error('should not create'); }),
  stopBuild: vi.fn(() => true),
}));

vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSession: (id: string) => mocks.live.get(id) || null,
  restoreSession: mocks.restoreSession,
  createSession: mocks.createSession,
  touchSession: () => {},
}));
vi.mock('../agent/nativeStreamProcessor.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  stopBuild: mocks.stopBuild,
}));
vi.mock('../glue/glueClient.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isGlueAvailable: () => false,
}));

import { attachWsHandler } from '../ws/handler.js';

let server: http.Server;
let port: number;

beforeAll(async () => {
  server = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  attachWsHandler(wss);
  server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  mocks.live.clear();
  mocks.restoreSession.mockReset().mockResolvedValue(null);
  mocks.createSession.mockClear();
  mocks.stopBuild.mockClear();
});

function ownerSession(sessionId: string) {
  return {
    sessionId, userId: 'anon_owner', anonBinding: 'owner-binding', state: 'running',
    wsClients: new Set(), wsClientsMeta: new Map(), model: 'm',
  };
}

type Outcome = { code: number; messages: any[] };

/** Connect as a fresh anonymous browser; run `onReady` once the socket is ready. */
function connect(sessionId: string, onReady?: (ws: WebSocket) => void): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${sessionId}&userId=anon_attacker`);
    const messages: any[] = [];
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      messages.push(msg);
      if (msg.type === 'ready' && onReady) onReady(ws);
    });
    ws.on('close', (code) => resolve({ code, messages }));
    setTimeout(() => ws.close(1000), 1500);
  });
}

describe('per-message session ownership', () => {
  it('refuses a session-bound message once a session the caller does not own is live', async () => {
    const outcome = await connect('sess-race-1', (ws) => {
      // The owner's session became live after this connection passed the
      // upgrade checks (for example, a restore finished on another socket).
      mocks.live.set('sess-race-1', ownerSession('sess-race-1'));
      ws.send(JSON.stringify({ type: 'stop' }));
    });
    expect(mocks.stopBuild).not.toHaveBeenCalled();
    expect(outcome.code).toBe(4403);
  });

  it('still answers heartbeats without a session', async () => {
    const outcome = await connect('sess-free-1', (ws) => {
      ws.send(JSON.stringify({ type: 'heartbeat' }));
      setTimeout(() => ws.close(1000), 50);
    });
    expect(outcome.messages.some((m) => m.type === 'heartbeat-ack')).toBe(true);
  });
});

describe('restore outcomes at connect', () => {
  it('refuses the connection when a concurrent restore made someone else\'s session live', async () => {
    mocks.restoreSession.mockImplementation(async (id: string) => {
      mocks.live.set(id, ownerSession(id));
      return null; // the other connection held the restore lock
    });
    const outcome = await connect('sess-race-2');
    expect(outcome.code).toBe(4403);
    expect(outcome.messages.some((m) => m.type === 'ready')).toBe(false);
  });

  it('refuses the connection when the restore fails', async () => {
    mocks.restoreSession.mockRejectedValue(new Error('convex timeout'));
    const outcome = await connect('sess-fail-1');
    expect(outcome.code).toBe(1013);
    expect(outcome.messages.some((m) => m.type === 'ready')).toBe(false);
  });

  it('does not start a new session over one whose restore failed on message', async () => {
    let calls = 0;
    mocks.restoreSession.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return null; // connect: nothing persisted yet
      throw new Error('convex timeout');
    });
    const outcome = await connect('sess-fail-2', (ws) => {
      ws.send(JSON.stringify({ type: 'message', message: 'build me a long and detailed todo application with many features please' }));
      setTimeout(() => ws.close(1000), 200);
    });
    expect(mocks.createSession).not.toHaveBeenCalled();
    expect(JSON.stringify(outcome.messages)).toMatch(/try again/i);
  });
});
