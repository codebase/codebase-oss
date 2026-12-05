import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { WebSocket, WebSocketServer } from 'ws';

import {
  WS_CLOSE_TOO_BIG,
  WS_MAX_CONNECTIONS_PER_IP,
  WS_MAX_PAYLOAD_BYTES,
  WS_PRE_AUTH_QUEUE_MAX_BYTES,
  WS_PRE_AUTH_QUEUE_MAX_MESSAGES,
  WS_SERVER_OPTIONS,
  createConnectionLimiter,
  createPreAuthQueue,
  messageByteLength,
  // @ts-expect-error — plain JS module
} from '../ws/connectionLimits.js';

describe('WS server options', () => {
  it('caps frames at about 1 MiB instead of the ws 100 MiB default', () => {
    expect(WS_SERVER_OPTIONS).toEqual({ noServer: true, maxPayload: WS_MAX_PAYLOAD_BYTES });
    expect(WS_MAX_PAYLOAD_BYTES).toBe(1024 * 1024);
  });

  it('a real server built from those options closes an oversized frame with 1009', async () => {
    const server = http.createServer();
    const wss = new WebSocketServer(WS_SERVER_OPTIONS);
    server.on('upgrade', (req, socket, head) => {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
    wss.on('connection', (ws) => ws.on('error', () => {}));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    try {
      const client = new WebSocket(`ws://127.0.0.1:${port}/ws`);
      await new Promise((resolve) => client.once('open', resolve));
      const closed = new Promise<number>((resolve) => client.once('close', (code) => resolve(code)));
      client.send(Buffer.alloc(WS_MAX_PAYLOAD_BYTES + 1));
      expect(await closed).toBe(WS_CLOSE_TOO_BIG);
    } finally {
      wss.close();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe('per-IP connection limiter', () => {
  it('admits up to the cap per address and frees a slot on release', () => {
    const limiter = createConnectionLimiter();
    for (let i = 0; i < WS_MAX_CONNECTIONS_PER_IP; i += 1) {
      expect(limiter.tryAcquire('203.0.113.1')).toBe(true);
    }
    expect(limiter.tryAcquire('203.0.113.1')).toBe(false);
    expect(limiter.tryAcquire('203.0.113.2')).toBe(true);
    limiter.release('203.0.113.1');
    expect(limiter.tryAcquire('203.0.113.1')).toBe(true);
  });

  it('forgets an address once its last socket closes', () => {
    const limiter = createConnectionLimiter({ maxPerIp: 2 });
    limiter.tryAcquire('a');
    limiter.release('a');
    limiter.release('a');
    expect(limiter.count('a')).toBe(0);
  });
});

describe('pre-auth queue', () => {
  it('drops past the message cap (long-standing behaviour)', () => {
    const q = createPreAuthQueue();
    for (let i = 0; i < WS_PRE_AUTH_QUEUE_MAX_MESSAGES; i += 1) expect(q.push('{}')).toBe('queued');
    expect(q.push('{}')).toBe('dropped');
    expect(q.drain()).toHaveLength(WS_PRE_AUTH_QUEUE_MAX_MESSAGES);
    expect(q.length).toBe(0);
  });

  it('reports overflow once queued bytes would exceed the cap', () => {
    const q = createPreAuthQueue();
    expect(q.push(Buffer.alloc(WS_MAX_PAYLOAD_BYTES))).toBe('queued');
    expect(q.push(Buffer.alloc(WS_MAX_PAYLOAD_BYTES))).toBe('queued');
    expect(q.bytes).toBe(WS_PRE_AUTH_QUEUE_MAX_BYTES);
    expect(q.push('x')).toBe('overflow');
  });

  it('measures every ws message representation', () => {
    expect(messageByteLength('é')).toBe(2);
    expect(messageByteLength(Buffer.alloc(3))).toBe(3);
    expect(messageByteLength([Buffer.alloc(2), Buffer.alloc(5)])).toBe(7);
    expect(messageByteLength(new ArrayBuffer(4))).toBe(4);
  });
});
