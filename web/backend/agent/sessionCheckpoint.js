/**
 * Session Checkpointing (Q-15)
 *
 * For long-running agent sessions (100+ turns) we need durable snapshots
 * so a user who disconnects and returns can resume without replaying the
 * whole transcript. A checkpoint captures:
 *   - lastTurnIndex  — highest turn index included in this snapshot
 *   - messages       — POST-COMPACTION message list (so resume does not
 *                      re-run summarisation)
 *   - stats          — compactionCount / token totals, for continuity
 *
 * The store is pluggable: in-memory for tests; the production binding is
 * expected to back this with a Convex `sessionCheckpoints` table (tracked
 * as P2 — see .settings/features/feature-extended-sessions.md).
 *
 * Trigger policy: every N turns (default 10). Callers invoke
 *   maybeCheckpoint(manager, sessionId, store)
 * after each completed turn; the helper no-ops unless the turn threshold
 * has been crossed since the last snapshot.
 */

import { createLogger } from '../lib/logger.js';

const log = createLogger('SessionCheckpoint');

export const DEFAULT_CHECKPOINT_EVERY_TURNS = 10;
export const CHECKPOINT_SCHEMA_VERSION = 2;

export function migrateCheckpoint(checkpoint) {
  if (!checkpoint) return null;
  const rawSchemaVersion = Number(checkpoint.schemaVersion || 1);
  const schemaVersion = Number.isFinite(rawSchemaVersion) ? rawSchemaVersion : 1;
  const migrated = { ...checkpoint };

  if (schemaVersion < 2 || !migrated.compactionDetails) {
    migrated.compactionDetails = migrated.compactionDetails || {
      readFiles: [],
      modifiedFiles: [],
    };
  }

  migrated.schemaVersion = Math.max(schemaVersion, CHECKPOINT_SCHEMA_VERSION);
  return migrated;
}

/**
 * Process-wide singleton checkpoint store. Shared between the build event
 * processor (writes checkpoints) and the session manager (reads on restore).
 */
let _globalStore = null;
export function getGlobalCheckpointStore() {
  if (!_globalStore) _globalStore = createMemoryCheckpointStore();
  return _globalStore;
}

/**
 * In-memory checkpoint store — default for tests and fallback when Convex
 * is not wired. One latest checkpoint per sessionId.
 */
export function createMemoryCheckpointStore() {
  /** @type {Map<string, object>} */
  const store = new Map();
  return {
    async save(sessionId, checkpoint) {
      store.set(sessionId, { ...migrateCheckpoint(checkpoint), savedAt: Date.now() });
      return store.get(sessionId);
    },
    async load(sessionId) {
      return migrateCheckpoint(store.get(sessionId) || null);
    },
    async clear(sessionId) {
      store.delete(sessionId);
    },
    _size() { return store.size; },
  };
}

/**
 * Snapshot a ConversationManager's current state.
 * @param {object} manager - ConversationManager instance
 * @param {number} turnIndex - The last turn index reflected in the snapshot
 * @returns {object} checkpoint payload
 */
export function snapshotManager(manager, turnIndex) {
  return {
    schemaVersion: CHECKPOINT_SCHEMA_VERSION,
    lastTurnIndex: turnIndex,
    messages: manager.getMessages(),
    compactionDetails: typeof manager.getCompactionDetails === 'function'
      ? manager.getCompactionDetails()
      : undefined,
    stats: {
      compactionCount: manager.compactionCount,
      totalInputTokens: manager.totalInputTokens,
      totalOutputTokens: manager.totalOutputTokens,
    },
  };
}

/**
 * Persist a checkpoint if the turn count has advanced past the threshold
 * since the last saved checkpoint.
 *
 * @param {object} args
 * @param {object} args.manager - ConversationManager
 * @param {string} args.sessionId
 * @param {object} args.store - {save, load}
 * @param {number} args.turnIndex - current turn index
 * @param {number} [args.every=DEFAULT_CHECKPOINT_EVERY_TURNS]
 * @param {string|number} [args.buildKey] - identifies the build the turn
 *   belongs to. Turn indexes restart every build, so the previous
 *   checkpoint's lastTurnIndex only counts within the same build.
 * @returns {Promise<object|null>} saved checkpoint, or null if not due
 */
export async function maybeCheckpoint({ manager, sessionId, store, turnIndex, every = DEFAULT_CHECKPOINT_EVERY_TURNS, buildKey = null }) {
  if (!sessionId || !store) return null;
  const existing = migrateCheckpoint(await store.load(sessionId));
  const sameBuild = (existing?.buildKey ?? null) === buildKey;
  const lastIdx = sameBuild ? (existing?.lastTurnIndex ?? -1) : -1;
  if (turnIndex - lastIdx < every) return null;
  const snap = { ...snapshotManager(manager, turnIndex), buildKey };
  const saved = await store.save(sessionId, snap);
  log.info('Session checkpoint saved', {
    sessionId,
    turnIndex,
    messageCount: snap.messages.length,
    compactionCount: snap.stats.compactionCount,
  });
  return saved;
}

/**
 * Resume a conversation from a checkpoint + any new messages produced
 * after the checkpoint. Returns the assembled message list.
 *
 * The expectation is `newMessages` are the messages for turns strictly
 * after `checkpoint.lastTurnIndex`. The caller is responsible for filtering
 * based on its own durable message log (e.g. Convex `messages` table).
 *
 * @param {object} checkpoint
 * @param {Array} newMessages
 * @returns {Array} assembled messages ready to hand to a ConversationManager
 */
export function assembleResumedMessages(checkpoint, newMessages = []) {
  const migrated = migrateCheckpoint(checkpoint);
  if (!migrated) return [...newMessages];
  return [...(migrated.messages || []), ...newMessages];
}

/**
 * Hydrate a fresh ConversationManager with the checkpointed messages and
 * stats. The manager's constructor-supplied contextWindow/thresholds are
 * preserved; only runtime state is replaced.
 */
export function hydrateManagerFromCheckpoint(manager, checkpoint, newMessages = []) {
  const migrated = migrateCheckpoint(checkpoint);
  const assembled = assembleResumedMessages(migrated, newMessages);
  manager.importMessages(assembled);
  if (migrated?.stats) {
    manager.compactionCount = migrated.stats.compactionCount || 0;
    manager.totalInputTokens = migrated.stats.totalInputTokens || 0;
    manager.totalOutputTokens = migrated.stats.totalOutputTokens || 0;
  }
  if (migrated?.compactionDetails && typeof manager.importCompactionDetails === 'function') {
    manager.importCompactionDetails(migrated.compactionDetails);
  }
  return manager;
}
