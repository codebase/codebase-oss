import { describe, expect, it, vi } from 'vitest';
import { confirmSwitchAwayFromBuild, planSessionLoad } from './sessionLoadPlan';

function makeWs(readyState = 1) {
  const sent: string[] = [];
  return { readyState, send: (p: string) => { sent.push(p); }, sent };
}

describe('planSessionLoad', () => {
  it('keeps the live transcript when the socket is already bound to the session', () => {
    expect(planSessionLoad({ sessionIdToLoad: 'a', boundSessionId: 'a' }).reconnect).toBe(false);
    expect(planSessionLoad({ sessionIdToLoad: 'b', boundSessionId: 'a' }).reconnect).toBe(true);
  });
});

describe('confirmSwitchAwayFromBuild', () => {
  it('switches freely with no build running', () => {
    const ws = makeWs();
    const confirm = vi.fn(() => true);
    expect(confirmSwitchAwayFromBuild(false, ws, confirm)).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(ws.sent).toEqual([]);
  });

  it('stops the running build when the user confirms the switch', () => {
    const ws = makeWs();
    expect(confirmSwitchAwayFromBuild(true, ws, () => true)).toBe(true);
    expect(ws.sent).toEqual([JSON.stringify({ type: 'stop' })]);
  });

  it('neither stops nor switches when the user cancels', () => {
    const ws = makeWs();
    expect(confirmSwitchAwayFromBuild(true, ws, () => false)).toBe(false);
    expect(ws.sent).toEqual([]);
  });

  it('still switches when the socket is already closed', () => {
    const ws = makeWs(3);
    expect(confirmSwitchAwayFromBuild(true, ws, () => true)).toBe(true);
    expect(ws.sent).toEqual([]);
  });
});
