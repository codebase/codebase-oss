import { describe, it, expect } from 'vitest';
import {
  createMemoryCheckpointStore,
  snapshotManager,
  maybeCheckpoint,
  assembleResumedMessages,
  hydrateManagerFromCheckpoint,
  DEFAULT_CHECKPOINT_EVERY_TURNS,
  CHECKPOINT_SCHEMA_VERSION,
  migrateCheckpoint,
} from '../agent/sessionCheckpoint.js';
import { ConversationManager } from '../agent/conversationManager.js';

function makeManager(messageCount = 0) {
  const m = new ConversationManager({ contextWindow: 128_000 });
  m.setSystemPrompt('sys');
  for (let i = 0; i < messageCount; i++) {
    m.addMessage({ role: i % 2 === 0 ? 'user' : 'assistant', content: `turn ${i}` });
  }
  return m;
}

describe('sessionCheckpoint — memory store', () => {
  it('save + load round-trip returns the saved checkpoint', async () => {
    const store = createMemoryCheckpointStore();
    const m = makeManager(4);
    const snap = snapshotManager(m, 4);
    await store.save('s1', snap);
    const loaded = await store.load('s1');
    expect(loaded?.schemaVersion).toBe(CHECKPOINT_SCHEMA_VERSION);
    expect(loaded?.lastTurnIndex).toBe(4);
    expect(loaded?.messages.length).toBe(snap.messages.length);
    expect(loaded?.savedAt).toBeTypeOf('number');
  });

  it('load returns null when no checkpoint exists', async () => {
    const store = createMemoryCheckpointStore();
    expect(await store.load('missing')).toBeNull();
  });

  it('clear removes the checkpoint', async () => {
    const store = createMemoryCheckpointStore();
    await store.save('s1', { lastTurnIndex: 1, messages: [], stats: {} });
    await store.clear('s1');
    expect(await store.load('s1')).toBeNull();
  });
});

describe('snapshotManager', () => {
  it('captures messages + stats', () => {
    const m = makeManager(2);
    m.compactionCount = 1;
    m.totalInputTokens = 123;
    m.totalOutputTokens = 45;
    const snap = snapshotManager(m, 2);
    expect(snap.schemaVersion).toBe(CHECKPOINT_SCHEMA_VERSION);
    expect(snap.lastTurnIndex).toBe(2);
    expect(snap.messages[0].role).toBe('system');
    expect(snap.stats).toEqual({ compactionCount: 1, totalInputTokens: 123, totalOutputTokens: 45 });
  });

  it('captures structured compaction file-operation details', () => {
    const m = makeManager(0);
    m.importCompactionDetails({
      readFiles: ['src/App.tsx'],
      modifiedFiles: ['src/App.tsx', 'app/page.tsx'],
    });

    const snap = snapshotManager(m, 1);

    expect(snap.compactionDetails).toEqual({
      readFiles: ['src/App.tsx'],
      modifiedFiles: ['app/page.tsx', 'src/App.tsx'],
    });
  });
});

describe('migrateCheckpoint', () => {
  it('adds schema version and empty compaction details to legacy checkpoints', () => {
    const migrated = migrateCheckpoint({
      lastTurnIndex: 1,
      messages: [],
      stats: {},
    });

    expect(migrated?.schemaVersion).toBe(CHECKPOINT_SCHEMA_VERSION);
    expect(migrated?.compactionDetails).toEqual({
      readFiles: [],
      modifiedFiles: [],
    });
  });

  it('normalizes missing compaction details even when a checkpoint has a version', () => {
    const migrated = migrateCheckpoint({
      schemaVersion: CHECKPOINT_SCHEMA_VERSION,
      lastTurnIndex: 1,
      messages: [],
      stats: {},
    });

    expect(migrated?.compactionDetails).toEqual({
      readFiles: [],
      modifiedFiles: [],
    });
  });
});

describe('maybeCheckpoint — threshold trigger', () => {
  it('no-ops when turnIndex has not advanced past threshold', async () => {
    const store = createMemoryCheckpointStore();
    const m = makeManager(2);
    const saved = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 5, every: 10 });
    expect(saved).toBeNull();
    expect(await store.load('s1')).toBeNull();
  });

  it('saves when turn gap meets threshold from -1 baseline', async () => {
    const store = createMemoryCheckpointStore();
    const m = makeManager(10);
    const saved = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 10, every: 10 });
    expect(saved).not.toBeNull();
    expect(saved?.lastTurnIndex).toBe(10);
  });

  it('does not re-save if gap since previous is under threshold', async () => {
    const store = createMemoryCheckpointStore();
    const m = makeManager(10);
    await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 10, every: 10 });
    const second = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 15, every: 10 });
    expect(second).toBeNull();
  });

  it('starts a new turn count for each build', async () => {
    // Turn indexes restart at 0 every build. Comparing against the previous
    // build's lastTurnIndex left the checkpoint stale for most of the next.
    const store = createMemoryCheckpointStore();
    const m = makeManager(10);
    await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 40, every: 10, buildKey: 'build-1' });
    const next = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 10, every: 10, buildKey: 'build-2' });
    expect(next).toMatchObject({ lastTurnIndex: 10, buildKey: 'build-2' });
    const same = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 15, every: 10, buildKey: 'build-2' });
    expect(same).toBeNull();
  });

  it('re-saves when gap since previous checkpoint exceeds threshold', async () => {
    const store = createMemoryCheckpointStore();
    const m = makeManager(10);
    await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 10, every: 10 });
    const second = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 20, every: 10 });
    expect(second?.lastTurnIndex).toBe(20);
  });

  it('default threshold is 10', () => {
    expect(DEFAULT_CHECKPOINT_EVERY_TURNS).toBe(10);
  });
});

describe('assembleResumedMessages', () => {
  it('concatenates checkpoint messages with new messages in order', () => {
    const checkpoint = {
      lastTurnIndex: 10,
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'ckpt-u' },
        { role: 'assistant', content: 'ckpt-a' },
      ],
      stats: {},
    };
    const fresh = [
      { role: 'user', content: 'new-u' },
      { role: 'assistant', content: 'new-a' },
    ];
    const assembled = assembleResumedMessages(checkpoint, fresh);
    expect(assembled.length).toBe(5);
    expect(assembled[0].content).toBe('sys');
    expect(assembled[3].content).toBe('new-u');
    expect(assembled[4].content).toBe('new-a');
  });

  it('returns only new messages when checkpoint is null', () => {
    const fresh = [{ role: 'user', content: 'x' }];
    expect(assembleResumedMessages(null, fresh)).toEqual(fresh);
  });
});

describe('hydrateManagerFromCheckpoint', () => {
  it('replays checkpoint + new messages into a fresh manager with stats preserved', () => {
    const fresh = new ConversationManager({ contextWindow: 128_000 });
    const checkpoint = {
      lastTurnIndex: 10,
      messages: [
        { role: 'system', content: 'sys' },
        { role: 'user', content: 'u1' },
        { role: 'assistant', content: 'a1' },
      ],
      stats: { compactionCount: 2, totalInputTokens: 100, totalOutputTokens: 50 },
      compactionDetails: {
        readFiles: ['src/App.tsx'],
        modifiedFiles: ['app/page.tsx'],
      },
    };
    const newMessages = [{ role: 'user', content: 'u2' }];
    hydrateManagerFromCheckpoint(fresh, checkpoint, newMessages);
    const msgs = fresh.getMessages();
    expect(msgs.length).toBe(4);
    expect(msgs[3].content).toBe('u2');
    expect(fresh.compactionCount).toBe(2);
    expect(fresh.totalInputTokens).toBe(100);
    expect(fresh.getCompactionDetails()).toEqual({
      readFiles: ['src/App.tsx'],
      modifiedFiles: ['app/page.tsx'],
    });
  });
});

describe('checkpoint compaction integration', () => {
  it('checkpoint after compaction carries post-compaction messages', async () => {
    // Simulate: ConversationManager whose messages have been replaced by a
    // compact-produced shorter list. The snapshot reflects what the LLM will
    // see on resume, avoiding re-compaction.
    const m = makeManager(0);
    m.importMessages([
      { role: 'system', content: 'sys' },
      { role: 'system', content: '[Conversation compacted — summary]\nhistory summary here' },
      { role: 'user', content: 'latest-user' },
      { role: 'assistant', content: 'latest-assistant' },
    ]);
    m.compactionCount = 1;

    const store = createMemoryCheckpointStore();
    const saved = await maybeCheckpoint({ manager: m, sessionId: 's1', store, turnIndex: 10, every: 10 });
    expect(saved?.messages.length).toBe(4);
    // Recent verbatim messages present:
    expect(saved?.messages.some((x: any) => x.content === 'latest-user')).toBe(true);
    // Compaction summary preserved (no second compaction needed on resume):
    expect(saved?.messages.some((x: any) => /summary/.test(x.content))).toBe(true);
    expect(saved?.stats.compactionCount).toBe(1);
  });
});
