/**
 * Q-17: sessionRestore envelope client helper.
 */
import { describe, it, expect, vi } from 'vitest';
import { buildSessionRestoreEnvelope, sendSessionRestore } from './sessionRestoreEmit';

describe('buildSessionRestoreEnvelope', () => {
  it('returns a well-formed envelope for a valid sessionId', () => {
    expect(buildSessionRestoreEnvelope('s-abc123')).toEqual({
      type: 'sessionRestore',
      sessionId: 's-abc123',
    });
  });

  it('rejects empty sessionIds', () => {
    expect(buildSessionRestoreEnvelope('')).toBeNull();
  });

  it('rejects non-string sessionIds', () => {
    // @ts-expect-error — testing runtime defense
    expect(buildSessionRestoreEnvelope(null)).toBeNull();
    // @ts-expect-error — testing runtime defense
    expect(buildSessionRestoreEnvelope(42)).toBeNull();
  });
});

describe('sendSessionRestore', () => {
  function makeWs(readyState = 1) {
    return { readyState, send: vi.fn() };
  }

  it('sends the serialized envelope over an OPEN socket', () => {
    const ws = makeWs(1);
    expect(sendSessionRestore(ws, 's1')).toBe(true);
    expect(ws.send).toHaveBeenCalledOnce();
    const sent = JSON.parse(ws.send.mock.calls[0]![0] as string);
    expect(sent).toEqual({ type: 'sessionRestore', sessionId: 's1' });
  });

  it('does not send on a non-OPEN socket', () => {
    const ws = makeWs(0 /* CONNECTING */);
    expect(sendSessionRestore(ws, 's1')).toBe(false);
    expect(ws.send).not.toHaveBeenCalled();
  });

  it('is safe to call repeatedly — each call is an independent send', () => {
    // Idempotent at the server layer; emitter just sends whenever asked.
    const ws = makeWs(1);
    sendSessionRestore(ws, 's1');
    sendSessionRestore(ws, 's1');
    expect(ws.send).toHaveBeenCalledTimes(2);
  });

  it('returns false when ws is null', () => {
    expect(sendSessionRestore(null, 's1')).toBe(false);
  });
});
