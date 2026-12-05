/**
 * Anonymous session takeover: restoring a persisted anonymous session must
 * require the signed anonymous cookie of the browser that created it. The
 * sessionId used to be enough, so a leaked id handed over the session.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  convexQuery: vi.fn(),
  convexMutation: vi.fn(async () => null),
  readMetadata: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: mocks.convexQuery,
  convexMutation: mocks.convexMutation,
}));
vi.mock('../lib/metadata.js', () => ({
  readMetadata: mocks.readMetadata,
  writeMetadata: vi.fn(async () => undefined),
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
import { getSession, restoreSession, sessions } from '../agent/sessionManager.js';

const PERSISTED = {
  sessionId: 'sess-bound',
  userId: 'anon_owner',
  projectId: 'proj-1',
  projectDir: 'generated-projects/anon_owner/proj-1',
  state: 'idle',
  lastActivity: Date.now(),
};

beforeEach(() => {
  sessions.clear();
  mocks.convexQuery.mockReset();
  mocks.convexQuery.mockResolvedValue(PERSISTED);
  mocks.readMetadata.mockReset();
  mocks.readMetadata.mockResolvedValue({ anonBinding: 'binding-owner' });
});

describe('restoreSession anonymous binding', () => {
  it('refuses an anonymous caller from another browser, even with the owner anon id', async () => {
    for (const [userId, callerBinding] of [
      ['anon_attacker', 'binding-attacker'],
      ['anon_owner', 'binding-attacker'],
      ['anon_owner', null],
    ] as const) {
      await expect(restoreSession('sess-bound', userId, { callerBinding }), `${userId}/${callerBinding}`)
        .rejects.toMatchObject({ code: 'FORBIDDEN' });
      expect(getSession('sess-bound')).toBeNull();
    }
  });

  it('refuses a signed-in caller claiming it without the creating browser cookie', async () => {
    await expect(restoreSession('sess-bound', 'attacker@example.com', {
      claimAnonId: 'anon_owner',
      callerBinding: 'binding-attacker',
    })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(mocks.convexMutation).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ anonUserId: 'anon_owner' }),
    );
  });

  it('restores for the creating browser and keeps the binding on the entry', async () => {
    const restored = await restoreSession('sess-bound', 'anon_rotated-display-id', { callerBinding: 'binding-owner' });
    expect(restored?.entry).toMatchObject({ userId: 'anon_owner', anonBinding: 'binding-owner' });
  });

  it('trusted server-side restores (no callerBinding) are unaffected', async () => {
    const restored = await restoreSession('sess-bound', 'anon_owner');
    expect(restored?.entry?.userId).toBe('anon_owner');
  });
});
