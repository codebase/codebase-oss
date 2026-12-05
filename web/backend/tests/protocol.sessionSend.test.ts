import { describe, expect, it, vi } from 'vitest';

import { sendToSession } from '../ws/protocol.js';

function socket(readyState: number) {
  return { readyState, send: vi.fn() } as any;
}

describe('sendToSession', () => {
  it('delivers an async result to a replacement socket after reconnect', () => {
    const stale = socket(3);
    const replacement = socket(1);
    const session = { wsClients: new Set([replacement]) } as any;

    sendToSession(session, stale, 'plan-generated', { markdown: '# Plan' });

    expect(stale.send).not.toHaveBeenCalled();
    expect(replacement.send).toHaveBeenCalledWith(JSON.stringify({
      type: 'plan-generated',
      markdown: '# Plan',
    }));
  });

  it('falls back to the originating socket before a session client set exists', () => {
    const origin = socket(1);

    sendToSession({}, origin, 'plan-generated', { markdown: '# Plan' });

    expect(origin.send).toHaveBeenCalledOnce();
  });
});
