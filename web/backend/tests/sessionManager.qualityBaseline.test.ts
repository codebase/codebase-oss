/**
 * The quality baseline (unresolved findings of the last accepted build) must
 * survive a backend restart: without it the next follow-up would again be
 * repaired and rolled back for findings it did not introduce.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(async () => null),
  readMetadata: vi.fn(),
  writeMetadata: vi.fn(async () => undefined),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: mocks.convexMutation,
}));
vi.mock('../lib/metadata.js', () => ({
  readMetadata: mocks.readMetadata,
  writeMetadata: mocks.writeMetadata,
}));
vi.mock('../agent/conversationFile.js', () => ({
  readConversationFile: vi.fn(async () => null),
  writeConversationFile: vi.fn(async () => undefined),
  appendToConversationFile: vi.fn(async () => undefined),
}));
vi.mock('../lib/sessionStore.js', () => ({
  storeSession: vi.fn(async () => undefined),
  removeSession: vi.fn(async () => undefined),
  touchSessionRedis: vi.fn(async () => undefined),
}));

// @ts-expect-error — plain JS module
import { persistSession, restoreSession, sessions } from '../agent/sessionManager.js';

const BASELINE = {
  version: 1,
  signatures: ['browser-layout-quality-error|mobile horizontal overflow at /: document scrollwidth is # in a # viewport'],
  recordedAt: 1,
};

const PERSISTED = {
  sessionId: 'sess-baseline',
  userId: 'user-1',
  projectId: 'proj-1',
  projectDir: 'generated-projects/user-1/proj-1',
  state: 'idle',
  lastActivity: Date.now(),
};

beforeEach(() => {
  sessions.clear();
  mocks.convexQuery.mockReset();
  mocks.readMetadata.mockReset();
  mocks.writeMetadata.mockClear();
  mocks.readMetadata.mockResolvedValue({ userId: 'user-1', qualityBaseline: BASELINE });
});

describe('quality baseline persistence', () => {
  it('restores the baseline from project metadata alongside a Convex session', async () => {
    mocks.convexQuery.mockResolvedValue(PERSISTED);
    const restored = await restoreSession('sess-baseline', 'user-1');
    expect(restored?.entry.qualityBaseline).toEqual(BASELINE);
  });

  it('writes the baseline back to project metadata', async () => {
    mocks.convexQuery.mockResolvedValue(PERSISTED);
    const restored = await restoreSession('sess-baseline', 'user-1');
    restored.entry.qualityBaseline = { ...BASELINE, recordedAt: 2 };

    await persistSession('sess-baseline');

    expect(mocks.writeMetadata).toHaveBeenCalledWith(
      restored.entry.projectDir,
      expect.objectContaining({ qualityBaseline: { ...BASELINE, recordedAt: 2 } }),
    );
  });
});
