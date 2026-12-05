/**
 * Unit tests for backend/ws/protocol.js
 * Tier 1 — Pure functions for WebSocket message sending
 */
import { describe, it, expect, vi } from 'vitest';
import { send, sendError, broadcast } from '../ws/protocol.js';

function createMockWs(readyState = 1) {
  return {
    readyState,
    send: vi.fn(),
  };
}

describe('send', () => {
  it('should serialize JSON with type and payload', () => {
    const ws = createMockWs();
    send(ws, 'ready', { sessionId: 's1' });
    expect(ws.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(ws.send.mock.calls[0]![0]);
    expect(sent).toEqual({ type: 'ready', sessionId: 's1' });
  });

  it('should merge payload into the message', () => {
    const ws = createMockWs();
    send(ws, 'chunk', { text: 'hello', index: 0 });
    const sent = JSON.parse(ws.send.mock.calls[0]![0]);
    expect(sent.type).toBe('chunk');
    expect(sent.text).toBe('hello');
    expect(sent.index).toBe(0);
  });

  it('should skip sending when connection is not OPEN (readyState !== 1)', () => {
    const wsClosed = createMockWs(3); // CLOSED
    send(wsClosed, 'ready');
    expect(wsClosed.send).not.toHaveBeenCalled();
  });

  it('should send with empty payload by default', () => {
    const ws = createMockWs();
    send(ws, 'ping');
    const sent = JSON.parse(ws.send.mock.calls[0]![0]);
    expect(sent).toEqual({ type: 'ping' });
  });
});

describe('sendError', () => {
  it('should send an error type message', () => {
    const ws = createMockWs();
    sendError(ws, 'Something went wrong');
    const sent = JSON.parse(ws.send.mock.calls[0]![0]);
    expect(sent.type).toBe('error');
    expect(sent.message).toBe('Something went wrong');
  });

  it('should skip when connection is closed', () => {
    const ws = createMockWs(0); // CONNECTING
    sendError(ws, 'test');
    expect(ws.send).not.toHaveBeenCalled();
  });
});

describe('broadcast', () => {
  it('should send to all OPEN clients', () => {
    const ws1 = createMockWs(1);
    const ws2 = createMockWs(1);
    const clients = new Set([ws1, ws2]);
    broadcast(clients, 'update', { data: 'hello' });
    expect(ws1.send).toHaveBeenCalledOnce();
    expect(ws2.send).toHaveBeenCalledOnce();
    const sent1 = JSON.parse(ws1.send.mock.calls[0]![0]);
    expect(sent1.type).toBe('update');
    expect(sent1.data).toBe('hello');
  });

  it('should skip non-OPEN clients', () => {
    const wsOpen = createMockWs(1);
    const wsClosed = createMockWs(3);
    const clients = new Set([wsOpen, wsClosed]);
    broadcast(clients, 'update');
    expect(wsOpen.send).toHaveBeenCalledOnce();
    expect(wsClosed.send).not.toHaveBeenCalled();
  });

  it('should handle empty client set', () => {
    const clients = new Set();
    expect(() => broadcast(clients, 'update')).not.toThrow();
  });
});
