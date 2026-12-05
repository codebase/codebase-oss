/**
 * `set-scaffold` is how the Base builder pins its scaffold before the first
 * prompt; the recipe (payments/social/game/mint) rides on the same message.
 * The backend trusts only the id — the prompt text lives in
 * services/baseRecipes.js — and drops a recipe that is unknown or attached to
 * a non-Base scaffold instead of failing the pin.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

const mocks = vi.hoisted(() => ({
  session: null as any,
}));

vi.mock('../agent/sessionManager.js', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getSession: () => mocks.session,
  restoreSession: async () => null,
  persistSession: vi.fn(),
  touchSession: () => {},
}));

import { attachWsHandler } from '../ws/handler.js';
import { resetBuckets } from '../middleware/rateLimit.js';

let server: http.Server;
let port: number;
let sessionCounter = 0;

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
  resetBuckets();
  sessionCounter += 1;
  mocks.session = {
    sessionId: `set-scaffold-${sessionCounter}`,
    projectId: 'p1',
    state: 'idle',
    model: 'm',
    wsClients: new Set(),
    wsClientsMeta: new Map(),
  };
});

type Msg = Record<string, any>;

async function connect() {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?session=${mocks.session.sessionId}&userId=anon_tester`);
  const messages: Msg[] = [];
  const waiters: Array<() => void> = [];
  ws.on('message', (raw) => {
    messages.push(JSON.parse(raw.toString()));
    for (const check of waiters.splice(0)) check();
  });
  const waitFor = (predicate: (messages: Msg[]) => boolean, timeoutMs = 5_000) => new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out; saw ${JSON.stringify(messages.map((m) => m.type))}`)), timeoutMs);
    const check = () => {
      if (!predicate(messages)) { waiters.push(check); return; }
      clearTimeout(timer);
      resolve();
    };
    check();
  });
  await waitFor((m) => m.some((x) => x.type === 'ready'));
  return {
    messages,
    waitFor,
    send: (message: Msg) => ws.send(JSON.stringify(message)),
    close: () => ws.close(),
  };
}

const changed = (messages: Msg[]) => messages.filter((m) => m.type === 'scaffold-changed');

describe('set-scaffold carries the Base recipe', () => {
  it('pins scaffold-base with its recipe and acknowledges both', async () => {
    const client = await connect();
    client.send({ type: 'set-scaffold', scaffoldId: 'scaffold-base', recipe: 'mint' });
    await client.waitFor((m) => changed(m).length === 1);

    expect(changed(client.messages)[0]).toMatchObject({ scaffoldId: 'scaffold-base', recipe: 'mint' });
    expect(mocks.session.scaffoldId).toBe('scaffold-base');
    expect(mocks.session.recipe).toBe('mint');
    client.close();
  });

  it('drops an unknown recipe and any recipe on a non-Base scaffold', async () => {
    const client = await connect();
    client.send({ type: 'set-scaffold', scaffoldId: 'scaffold-base', recipe: 'finance' });
    await client.waitFor((m) => changed(m).length === 1);
    expect(changed(client.messages)[0]).toMatchObject({ scaffoldId: 'scaffold-base', recipe: null });
    expect(mocks.session.recipe).toBeNull();

    client.send({ type: 'set-scaffold', scaffoldId: 'scaffold-next', recipe: 'payments' });
    await client.waitFor((m) => changed(m).length === 2);
    expect(changed(client.messages)[1]).toMatchObject({ scaffoldId: 'scaffold-next', recipe: null });
    expect(mocks.session.scaffoldId).toBe('scaffold-next');
    expect(mocks.session.recipe).toBeNull();
    client.close();
  });

  it('clears the recipe with the pin', async () => {
    const client = await connect();
    client.send({ type: 'set-scaffold', scaffoldId: 'scaffold-base', recipe: 'game' });
    await client.waitFor((m) => changed(m).length === 1);
    client.send({ type: 'set-scaffold', scaffoldId: null });
    await client.waitFor((m) => changed(m).length === 2);

    expect(changed(client.messages)[1]).toEqual(expect.objectContaining({ scaffoldId: null, recipe: null }));
    expect(mocks.session.scaffoldId).toBeUndefined();
    expect(mocks.session.recipe).toBeNull();
    client.close();
  });

  it('still rejects an id that is neither routable nor the Base scaffold', async () => {
    const client = await connect();
    client.send({ type: 'set-scaffold', scaffoldId: 'scaffold-base-finance', recipe: 'payments' });
    await client.waitFor((m) => m.some((x) => x.type === 'error'));
    expect(changed(client.messages)).toEqual([]);
    expect(mocks.session.recipe).toBeUndefined();
    client.close();
  });
});
