/**
 * A bearer token on the WebSocket carries its scopes and, for session-attach
 * tokens, the one session it was minted for. A read-only token can watch but
 * not drive a build, and cannot be replayed against another session.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const mocks = vi.hoisted(() => ({
  stopBuild: vi.fn(() => true),
}));

vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSession: () => null,
  restoreSession: async () => null,
  touchSession: () => {},
}));
vi.mock('../agent/nativeStreamProcessor.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  stopBuild: mocks.stopBuild,
}));

import { attachWsHandler } from '../ws/handler.js';
import { createJWT } from '../routes/oauth.js';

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

beforeEach(() => mocks.stopBuild.mockClear());

function run(session: string, token: string, send: Record<string, unknown>): Promise<{ code: number; messages: any[] }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${session}`, [`bearer.${token}`]);
    const messages: any[] = [];
    ws.on('error', reject);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      messages.push(msg);
      if (msg.type === 'ready') {
        ws.send(JSON.stringify(send));
        setTimeout(() => ws.close(1000), 100);
      }
    });
    ws.on('close', (code) => resolve({ code, messages }));
  });
}

const attachToken = (scopes: string[], sessionId = 'sess-a') =>
  createJWT({ sub: 'owner@example.com', scopes, client_id: 'session-attach', sessionId }, 300);

describe('WS bearer token scopes', () => {
  it('lets a chat:read attach token watch but not drive a build', async () => {
    const token = attachToken(['chat:read']);
    const stop = await run('sess-a', token, { type: 'stop' });
    expect(mocks.stopBuild).not.toHaveBeenCalled();
    expect(JSON.stringify(stop.messages)).toMatch(/insufficient_scope|scope/);

    const beat = await run('sess-a', token, { type: 'heartbeat' });
    expect(beat.messages.some((m) => m.type === 'heartbeat-ack')).toBe(true);
  });

  it('lets a builds:write token drive the build', async () => {
    await run('sess-a', attachToken(['builds:write']), { type: 'stop' });
    expect(mocks.stopBuild).toHaveBeenCalledTimes(1);
  });

  it('keeps first-party browser and CLI tokens working', async () => {
    const browser = createJWT({ sub: 'owner@example.com', client_id: 'session', scopes: ['inference', 'projects', 'credits'] }, 300);
    await run('sess-b', browser, { type: 'stop' });
    expect(mocks.stopBuild).toHaveBeenCalledTimes(1);
  });

  it('refuses an attach token presented for a different session', async () => {
    const outcome = await run('sess-other', attachToken(['builds:write'], 'sess-a'), { type: 'heartbeat' });
    expect(outcome.code).toBe(4403);
    expect(outcome.messages.some((m) => m.type === 'ready')).toBe(false);
  });
});
