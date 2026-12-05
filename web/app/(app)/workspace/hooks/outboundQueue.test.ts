import { describe, it, expect } from 'vitest';
import { OutboundQueue, type Sendable } from './outboundQueue';

function makeWs(readyState = 1): Sendable & { sent: string[] } {
  const sent: string[] = [];
  return {
    readyState,
    send(p: string) { sent.push(p); },
    sent,
  };
}

describe('OutboundQueue', () => {
  it('trySend sends immediately when the socket is open', () => {
    const ws = makeWs(1);
    const q = new OutboundQueue();
    expect(q.trySend(ws, 'a')).toBe(true);
    expect(ws.sent).toEqual(['a']);
    expect(q.size()).toBe(0);
  });

  it('trySend reports failure without queueing when the socket is closed, missing or throws', () => {
    const q = new OutboundQueue();
    expect(q.trySend(makeWs(0), 'a')).toBe(false);
    expect(q.trySend(null, 'b')).toBe(false);
    expect(q.trySend({ readyState: 1, send() { throw new Error('boom'); } }, 'c')).toBe(false);
    expect(q.size()).toBe(0);
  });

  it('regression: a failed build send is not replayed after the user retries', () => {
    const q = new OutboundQueue();
    const build = JSON.stringify({ type: 'message', message: 'make a game' });
    // Socket dropped: the caller is told the build did not go out.
    expect(q.trySend(makeWs(3 /* CLOSED */), build)).toBe(false);
    // Reconnect, then the user presses Send again.
    const fresh = makeWs(1);
    q.flush(fresh, 's1');
    expect(q.trySend(fresh, build)).toBe(true);
    // Exactly one build reached the server.
    expect(fresh.sent).toEqual([build]);
  });

  it('enqueueOrSend tells the caller when an idempotent message was queued', () => {
    const q = new OutboundQueue();
    expect(q.enqueueOrSend(makeWs(1), 'a', 's1')).toBe('sent');
    expect(q.enqueueOrSend(null, 'b', 's1')).toBe('queued');
    expect(q.enqueueOrSend(makeWs(0), 'c', 's1')).toBe('queued');
    expect(q.size()).toBe(2);
  });

  it('flush drains queued messages into a newly-open socket', () => {
    const q = new OutboundQueue();
    q.enqueueOrSend(null, 'a', 's1');
    q.enqueueOrSend(null, 'b', 's1');
    const ws = makeWs(1);
    expect(q.flush(ws, 's1')).toBe(2);
    expect(ws.sent).toEqual(['a', 'b']);
    expect(q.size()).toBe(0);
  });

  it('flush does nothing when the socket is not open', () => {
    const q = new OutboundQueue();
    q.enqueueOrSend(null, 'a', 's1');
    expect(q.flush(makeWs(0), 's1')).toBe(0);
    expect(q.size()).toBe(1);
  });

  it('regression: a message queued in one session is never flushed into another', () => {
    const q = new OutboundQueue();
    q.enqueueOrSend(null, 'comment-for-a', 'session-a');
    // User switches to session B before the socket reopens.
    const wsB = makeWs(1);
    expect(q.flush(wsB, 'session-b')).toBe(0);
    expect(wsB.sent).toEqual([]);
    expect(q.size()).toBe(0);
  });

  it('drops the oldest queued message past maxSize', () => {
    const q = new OutboundQueue(2);
    q.enqueueOrSend(null, 'a', 's1');
    q.enqueueOrSend(null, 'b', 's1');
    q.enqueueOrSend(null, 'c', 's1');
    const ws = makeWs(1);
    q.flush(ws, 's1');
    expect(ws.sent).toEqual(['b', 'c']);
  });
});
