/**
 * Shadow-writer that mirrors inline-array session appends into the
 * new sessionBuildLogs / sessionToolExecutions / sessionChatMessages
 * child tables. The legacy inline arrays stay populated for readers
 * that haven't migrated yet; child rows accumulate so the migration
 * off the 1 MB doc cap is a flip of the reader, not a backfill.
 *
 * All shadow writes are fire-and-forget. The original inline push
 * is the source of truth for in-memory correctness; the child write
 * failing must never block the build path.
 */

import { convexMutation } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('SessionLogShadow');

let _internal = null;
async function getInternal() {
  if (!_internal) {
    try {
      _internal = (await import('../../convex/_generated/api.js')).internal;
    } catch { /* not generated yet */ }
  }
  return _internal;
}

function summarize(text, max = 500) {
  if (text === undefined || text === null) return undefined;
  const s = typeof text === 'string' ? text : JSON.stringify(text);
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/**
 * Shadow-write a buildLedger entry to sessionBuildLogs.
 * @param {object} session                Live session object.
 * @param {object} entry                  The same payload pushed onto session.buildLedger.
 */
export function shadowBuildLedger(session, entry) {
  if (!session?.sessionId) return;
  void writeBuildLog(session.sessionId, entry).catch((err) => {
    log.warn('shadow buildLedger write failed', { sessionId: session.sessionId, error: err?.message });
  });
}

async function writeBuildLog(sessionId, entry) {
  const internal = await getInternal();
  if (!internal?.sessionLogs?.appendBuildLog) return;
  await convexMutation(internal.sessionLogs.appendBuildLog, {
    sessionId,
    kind: entry.isFollowUp ? 'follow-up' : 'initial',
    text: summarize(entry.model || 'unknown'),
    meta: {
      filesChanged: Array.isArray(entry.filesChanged) ? entry.filesChanged.slice(0, 64) : undefined,
      fileCount: entry.fileCount ?? 0,
      isFollowUp: !!entry.isFollowUp,
    },
    timestamp: entry.timestamp ? Date.parse(entry.timestamp) || Date.now() : Date.now(),
  });
}

/**
 * Shadow-write a tool execution row.
 * @param {object} session
 * @param {{toolName: string, input?: unknown, output?: unknown, durationMs?: number, success?: boolean, error?: string, turnIndex?: number}} entry
 */
export function shadowToolExecution(session, entry) {
  if (!session?.sessionId || !entry?.toolName) return;
  void writeToolExecution(session.sessionId, entry).catch((err) => {
    log.warn('shadow toolExecution write failed', { sessionId: session.sessionId, error: err?.message });
  });
}

async function writeToolExecution(sessionId, entry) {
  const internal = await getInternal();
  if (!internal?.sessionLogs?.appendToolExecution) return;
  await convexMutation(internal.sessionLogs.appendToolExecution, {
    sessionId,
    toolName: entry.toolName,
    inputSummary: summarize(entry.input),
    outputSummary: summarize(entry.output),
    durationMs: typeof entry.durationMs === 'number' ? entry.durationMs : undefined,
    success: typeof entry.success === 'boolean' ? entry.success : undefined,
    errorMessage: summarize(entry.error, 300),
    turnIndex: typeof entry.turnIndex === 'number' ? entry.turnIndex : undefined,
    timestamp: Date.now(),
  });
}

/**
 * Shadow-write a chat message row.
 * @param {object} session
 * @param {{role: string, content: string, meta?: object}} entry
 */
export function shadowChatMessage(session, entry) {
  if (!session?.sessionId || !entry?.role || typeof entry.content !== 'string') return;
  void writeChatMessage(session.sessionId, entry).catch((err) => {
    log.warn('shadow chatMessage write failed', { sessionId: session.sessionId, error: err?.message });
  });
}

async function writeChatMessage(sessionId, entry) {
  const internal = await getInternal();
  if (!internal?.sessionLogs?.appendChatMessage) return;
  await convexMutation(internal.sessionLogs.appendChatMessage, {
    sessionId,
    role: entry.role,
    content: entry.content.length > 8000 ? entry.content.slice(0, 8000) + '…[truncated]' : entry.content,
    meta: entry.meta,
    timestamp: Date.now(),
  });
}
