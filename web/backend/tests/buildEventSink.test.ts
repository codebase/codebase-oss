import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import {
  createBuildEventSink,
  createCollectingBuildEventSink,
  createNoopBuildEventSink,
  createReplayBuildEventSink,
  getBuildEvents,
  subscribeBuildEvents,
  clearBuildEvents,
  createWebSocketBuildEventSink,
  createSessionBuildEventSink,
  emitBuildEvent,
  recordBuildEvent,
  replaySessionCount,
  MAX_REPLAY_SESSIONS,
} from '../agent/buildEventSink.js';

describe('buildEventSink', () => {
  it('collects typed build events for REST/headless callers', () => {
    const sink = createCollectingBuildEventSink();

    sink.emit('file-created', { fileName: 'index.html', projectId: 'p1' });

    expect(sink.events).toEqual([
      { type: 'file-created', fileName: 'index.html', projectId: 'p1' },
    ]);
  });

  it('adapts typed build events to WebSocket messages', () => {
    const ws = { readyState: 1, send: vi.fn() };

    createWebSocketBuildEventSink(ws).emit('done', { projectId: 'p1' });

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'done', projectId: 'p1' }));
  });

  it('does not send to closed WebSockets', () => {
    const ws = { readyState: 3, send: vi.fn() };

    const sent = createWebSocketBuildEventSink(ws).emit('done', { projectId: 'p1' });

    expect(sent).toBe(false);
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('broadcasts session events past a stale socket to every open client', () => {
    const stale = { readyState: 3, send: vi.fn() };
    const current = { readyState: 1, send: vi.fn() };
    const secondTab = { readyState: 1, send: vi.fn() };
    const sink = createSessionBuildEventSink({
      wsClients: new Set([stale, current, secondTab]),
    });

    const sent = sink.emit('error', {
      errorType: 'auth_required',
      message: 'Sign in to keep building.',
    });

    const expected = JSON.stringify({
      type: 'error',
      errorType: 'auth_required',
      message: 'Sign in to keep building.',
    });
    expect(sent).toBe(true);
    expect(stale.send).not.toHaveBeenCalled();
    expect(current.send).toHaveBeenCalledWith(expected);
    expect(secondTab.send).toHaveBeenCalledWith(expected);
  });

  it('supports a no-op sink for background polling builds', () => {
    expect(() => createNoopBuildEventSink().emit('progress', { message: 'x' })).not.toThrow();
  });

  it('normalizes legacy WebSocket-like targets and native sinks', () => {
    const nativeSink = createCollectingBuildEventSink();
    expect(createBuildEventSink(nativeSink)).toBe(nativeSink);

    const ws = { readyState: 1, send: vi.fn() };
    const normalized = createBuildEventSink(ws);
    emitBuildEvent(normalized, 'progress', { message: 'hello' });

    expect(ws.send).toHaveBeenCalledWith(JSON.stringify({ type: 'progress', message: 'hello' }));
  });

  it('records replayable events and notifies subscribers by session', () => {
    clearBuildEvents('session-1');
    const listener = vi.fn();
    const unsubscribe = subscribeBuildEvents('session-1', listener);
    const sink = createReplayBuildEventSink('session-1');

    sink.emit('progress', { message: 'Working' });
    unsubscribe();
    sink.emit('done', { projectId: 'p1' });

    const events = getBuildEvents('session-1');
    expect(events.map((event) => event.type)).toEqual(['progress', 'done']);
    expect(events[0]?.payload).toEqual({ message: 'Working' });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0]?.[0]).toMatchObject({ type: 'progress' });

    expect(getBuildEvents('session-1', { sinceId: events[0]?.id }).map((event) => event.type)).toEqual(['done']);
    clearBuildEvents('session-1');
  });

  it('caps how many sessions keep a replay buffer, dropping the least recently written', () => {
    const ids = Array.from({ length: MAX_REPLAY_SESSIONS + 5 }, (_, i) => `cap-${i}`);
    for (const id of ids.slice(0, MAX_REPLAY_SESSIONS)) recordBuildEvent(id, 'progress', {});
    recordBuildEvent('cap-0', 'progress', {}); // cap-0 is recent again
    for (const id of ids.slice(MAX_REPLAY_SESSIONS)) recordBuildEvent(id, 'progress', {});

    expect(replaySessionCount()).toBeLessThanOrEqual(MAX_REPLAY_SESSIONS);
    expect(getBuildEvents('cap-0')).toHaveLength(2);
    expect(getBuildEvents('cap-1')).toHaveLength(0);
    expect(getBuildEvents(ids[ids.length - 1])).toHaveLength(1);
    for (const id of ids) clearBuildEvents(id);
  });
});
