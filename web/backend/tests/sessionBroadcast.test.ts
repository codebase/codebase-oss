import { describe, expect, it, vi } from 'vitest';

vi.mock('../agent/sessionEventLog.js', () => ({
  appendEvent: vi.fn().mockResolvedValue(undefined),
}));

import { createSessionBroadcast } from '../agent/build/sessionBroadcast.js';

function socket(readyState = 1) {
  return { readyState, send: vi.fn() } as any;
}

describe('createSessionBroadcast', () => {
  it('delivers terminal build state to every tab owned by the same user', () => {
    const firstTab = socket();
    const submittingTab = socket();
    const session = {
      sessionId: 'session-multi-tab',
      wsClients: new Set([firstTab, submittingTab]),
      wsClientsMeta: new Map([
        [firstTab, { userId: 'owner@example.com', clientId: 'tab_first' }],
        [submittingTab, { userId: 'owner@example.com', clientId: 'tab_submit' }],
      ]),
    } as any;

    createSessionBroadcast(session, { emit: vi.fn() })('done', { qaFailed: false });

    const message = JSON.stringify({ type: 'done', qaFailed: false });
    expect(firstTab.send).toHaveBeenCalledWith(message);
    expect(submittingTab.send).toHaveBeenCalledWith(message);
  });

  it('falls back to the supplied event sink when no session socket is connected', () => {
    const emit = vi.fn();
    createSessionBroadcast(
      { sessionId: 'session-no-tabs' } as any,
      { emit },
    )(
      'progress',
      { message: 'Working' },
    );
    expect(emit).toHaveBeenCalledWith('progress', { message: 'Working' });
  });
});
