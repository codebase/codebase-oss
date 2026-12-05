/**
 * The session id and anonymous user id from the WebSocket URL become path
 * segments (project dirs, event logs), so traversal payloads are refused at
 * the upgrade, before any session work runs.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const mocks = vi.hoisted(() => ({
  restoreSession: vi.fn(async () => null),
}));

vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSession: () => null,
  restoreSession: mocks.restoreSession,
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

function connect(query: string): Promise<{ code: number; ready: boolean }> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
    let ready = false;
    ws.on('error', reject);
    ws.on('message', (raw) => {
      if (JSON.parse(raw.toString()).type === 'ready') {
        ready = true;
        ws.close(1000);
      }
    });
    ws.on('close', (code) => resolve({ code, ready }));
  });
}

describe('WS upgrade identity validation', () => {
  it.each([
    '..',
    '../../etc',
    '..%2F..%2Fescape',
    'a/b',
    'x'.repeat(129),
    'has space',
  ])('refuses session=%s', async (session) => {
    mocks.restoreSession.mockClear();
    const result = await connect(`session=${encodeURIComponent(decodeURIComponent(session))}&userId=anon_ok`);
    expect(result.code).toBe(4400);
    expect(result.ready).toBe(false);
    expect(mocks.restoreSession).not.toHaveBeenCalled();
  });

  it.each([
    'anon_../../escape',
    'anon_',
    `anon_${'a'.repeat(65)}`,
    'anon_a/b',
  ])('refuses anonymous userId=%s', async (userId) => {
    const result = await connect(`session=s-valid_1&userId=${encodeURIComponent(userId)}`);
    expect(result.code).toBe(4400);
    expect(result.ready).toBe(false);
  });

  it('accepts well-formed ids', async () => {
    const result = await connect('session=s-valid_1&userId=anon_Abc-123_x');
    expect(result.ready).toBe(true);
  });
});
