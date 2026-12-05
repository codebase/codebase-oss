/**
 * A build that is already queued keeps running when the browser goes away.
 * Its terminal events must still be waiting for the next connection.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'fs/promises';
import os from 'os';
import path from 'path';

import { createSessionBroadcast } from '../agent/build/sessionBroadcast.js';
import { configureEventLog } from '../agent/sessionEventLog.js';
import { createReplayBuildEventSink, getBuildEvents, clearBuildEvents } from '../agent/buildEventSink.js';
import { buildSessionRestoredPayload, sendWsEventReplay } from '../ws/handler.js';

function socket(readyState = 1) {
  return { readyState, send: vi.fn() } as any;
}

describe('successful build after the browser disconnects', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'codebase-replay-'));
    configureEventLog({ baseDir: dir });
    clearBuildEvents('detached-session');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('replays the completion to the socket that reconnects afterwards', async () => {
    const browser = socket();
    const session = {
      sessionId: 'detached-session',
      projectId: '433ada42',
      model: 'd4f',
      state: 'running',
      wsClients: new Set([browser]),
    } as any;
    const emit = createSessionBroadcast(session, createReplayBuildEventSink(session.sessionId));

    emit('progress', { message: 'Writing src/App.tsx' });
    // Browser closes abnormally (1006) mid-build; the build keeps going.
    browser.readyState = 3;
    session.wsClients.delete(browser);
    emit('complete', { projectId: '433ada42', qaReady: true });
    emit('done', { projectId: '433ada42' });
    session.state = 'idle';
    session.buildCompleted = true;
    session.lastBuildOutcome = { status: 'completed', finishedAt: Date.now(), filesCreated: ['src/App.tsx'], fileCount: 1 };

    expect(browser.send).toHaveBeenCalledTimes(1);
    expect(getBuildEvents('detached-session').map((e) => e.type)).toEqual(['complete', 'done']);

    // Appends are fire-and-forget; wait until both terminal lines are on disk.
    const reconnected = socket();
    await vi.waitFor(async () => {
      reconnected.send.mockClear();
      const { replayed } = await sendWsEventReplay(reconnected, 'detached-session');
      expect(replayed).toBe(3);
    });
    const replayedTypes = reconnected.send.mock.calls.map((call: [string]) => JSON.parse(call[0]).type);
    expect(replayedTypes).toEqual(['progress', 'complete', 'done', 'replay-complete']);

    const restored = buildSessionRestoredPayload(session);
    expect(restored).toMatchObject({ buildOutcome: 'success', buildCompleted: true, buildRunning: false });
    expect(restored?.preQueueOutcome ?? null).toBeNull();
  });
});
