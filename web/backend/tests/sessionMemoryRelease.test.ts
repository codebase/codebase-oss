import { describe, expect, it, vi } from 'vitest';

// destroySession fires Redis, Convex and preview cleanup without awaiting it.
// Left real, that work can log after the test ends, and under full-suite load
// the log lands after the worker's RPC has closed ("Closing rpc while
// onUserConsoleLog was pending"), failing the run with every test green.
// This test only checks in-memory buffers, so the background work is stubbed.
vi.mock('../lib/sessionStore.js', () => ({
  storeSession: vi.fn(async () => {}),
  removeSession: vi.fn(async () => {}),
  touchSessionRedis: vi.fn(async () => {}),
}));
vi.mock('../lib/convexClient.js', () => ({
  convexMutation: vi.fn(async () => null),
  convexQuery: vi.fn(async () => null),
}));
vi.mock('../services/processManager.js', () => ({ stopServer: vi.fn(async () => {}) }));

// @ts-expect-error — plain JS module
import { destroySession, sessions } from '../agent/sessionManager.js';
// @ts-expect-error — plain JS module
import { getBuildEvents, recordBuildEvent } from '../agent/buildEventSink.js';
// @ts-expect-error — plain JS module
import { getSessionFileCache } from '../agent/fileCache.js';
// @ts-expect-error — plain JS module
import { getGlobalCheckpointStore } from '../agent/sessionCheckpoint.js';

describe('session teardown releases per-session buffers', () => {
  it('destroySession drops the build replay buffer and file cache', () => {
    const sessionId = 'mem-release-1';
    sessions.set(sessionId, { sessionId, userId: 'u1', wsClients: new Set() });
    recordBuildEvent(sessionId, 'progress', { message: 'x' });
    const cache = getSessionFileCache(sessionId);

    destroySession(sessionId);

    expect(getBuildEvents(sessionId)).toEqual([]);
    expect(getSessionFileCache(sessionId)).not.toBe(cache);
  });

  it('destroySession drops the conversation checkpoint', async () => {
    const sessionId = 'mem-release-2';
    const store = getGlobalCheckpointStore();
    await store.save(sessionId, { lastTurnIndex: 12, messages: [{ role: 'user', content: 'old' }] });
    sessions.set(sessionId, { sessionId, userId: 'u1', wsClients: new Set() });

    destroySession(sessionId);

    await vi.waitFor(async () => expect(await store.load(sessionId)).toBeNull());
  });
});
