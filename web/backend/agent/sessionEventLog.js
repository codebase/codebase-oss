/**
 * Per-Session Event Log (P0-1, persistence half)
 *
 * JSONL log of every WS event emitted during a build, persisted to
 * `<eventDir>/<sessionId>/events.jsonl`. Survives backend restart so:
 *   - operators can grep a single file to post-mortem any build
 *   - the diagnostics API can return `recentEvents[]` from disk
 *   - a follow-up replay-on-reconnect path has a stable on-disk format
 *
 * Scope:
 *   - Cap each file at MAX_BYTES (10 MB). When the cap is hit the file
 *     is rotated to `events.<turn>.jsonl` and a fresh file starts.
 *   - On `BUILD_STARTED` the caller can rotate explicitly via
 *     rotateForNewBuild() so each turn has its own log.
 *   - Failures in the log path NEVER throw to the caller — the build
 *     pipeline is the source of truth; the log is best-effort.
 */

import { promises as fs } from 'fs';
import path from 'path';

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB
const TAIL_DEFAULT = 200;
/** Rotated logs kept per session; every build rotates, so older ones go. */
export const MAX_ROTATED_EVENT_LOGS = 10;
const ROTATED_LOG_RE = /^events\.(\d+)\.jsonl$/;

let _baseDir = null;

/** Configure the on-disk root. Defaults to `data/sessions/`. */
export function configureEventLog({ baseDir }) {
  _baseDir = baseDir;
}

function getBaseDir() {
  return _baseDir || path.resolve(process.cwd(), 'data', 'sessions');
}

function sessionDir(sessionId) {
  const base = path.resolve(getBaseDir());
  const dir = path.resolve(base, String(sessionId));
  if (path.dirname(dir) !== base || path.basename(dir) !== String(sessionId)) throw new Error('invalid session id');
  return dir;
}

function eventsPath(sessionId) {
  return path.join(sessionDir(sessionId), 'events.jsonl');
}

/**
 * Append one event line. Best-effort: any IO error is swallowed so
 * the build pipeline never fails on log persistence.
 *
 * @param {string} sessionId
 * @param {string} type    WS event type (e.g. 'progress', 'tool-completed')
 * @param {object} payload Sanitized payload (caller has already stripped paths)
 */
export function appendEvent(sessionId, type, payload) {
  if (!sessionId || !type) return Promise.resolve();
  const line = JSON.stringify({
    t: Date.now(),
    type,
    payload: payload ?? null,
  }) + '\n';

  // Callers fire and forget. Unchained, each append races its own
  // mkdir/stat, so a replay could show 'done' before 'complete'. Queue
  // writes per session to keep the log in emit order.
  const previous = appendQueues.get(sessionId) || Promise.resolve();
  const written = previous.then(() => writeEventLine(sessionId, line));
  appendQueues.set(sessionId, written);
  written.then(() => {
    if (appendQueues.get(sessionId) === written) appendQueues.delete(sessionId);
  });
  return written;
}

const appendQueues = new Map();

async function writeEventLine(sessionId, line) {
  try {
    const file = eventsPath(sessionId);
    await fs.mkdir(sessionDir(sessionId), { recursive: true });
    let size = 0;
    try {
      const stat = await fs.stat(file);
      size = stat.size;
    } catch { /* fresh file */ }

    // Rotate if oversized — a single jsonl is O(MB), not O(GB).
    if (size > MAX_BYTES) {
      const rotated = path.join(sessionDir(sessionId), `events.${Date.now()}.jsonl`);
      await fs.rename(file, rotated).catch(() => {});
      await pruneRotatedLogs(sessionId);
    }

    await fs.appendFile(file, line, 'utf-8');
  } catch {
    // Best-effort — never throw out of the broadcast path.
  }
}

/**
 * Rotate the active log when a new build turn starts so each turn has
 * its own clean file. Existing log is renamed `events.<unixMs>.jsonl`.
 */
export async function rotateForNewBuild(sessionId) {
  if (!sessionId) return;
  try {
    const file = eventsPath(sessionId);
    await fs.access(file);
    const rotated = path.join(sessionDir(sessionId), `events.${Date.now()}.jsonl`);
    await fs.rename(file, rotated).catch(() => {});
    await pruneRotatedLogs(sessionId);
  } catch { /* nothing to rotate */ }
}

/** Delete all but the newest MAX_ROTATED_EVENT_LOGS rotated logs. */
async function pruneRotatedLogs(sessionId) {
  try {
    const dir = sessionDir(sessionId);
    const rotated = (await fs.readdir(dir))
      .map((name) => ({ name, at: Number(ROTATED_LOG_RE.exec(name)?.[1]) }))
      .filter((entry) => Number.isFinite(entry.at))
      .sort((a, b) => b.at - a.at);
    for (const entry of rotated.slice(MAX_ROTATED_EVENT_LOGS)) {
      await fs.unlink(path.join(dir, entry.name)).catch(() => {});
    }
  } catch { /* best-effort, like every log path */ }
}

/**
 * Read the last N events from the active log. Returns parsed objects
 * in chronological order. Returns [] on missing file or parse errors.
 */
export async function readRecentEvents(sessionId, { tail = TAIL_DEFAULT } = {}) {
  if (!sessionId) return [];
  try {
    const file = eventsPath(sessionId);
    const raw = await fs.readFile(file, 'utf-8');
    const lines = raw.trimEnd().split('\n');
    const slice = lines.slice(Math.max(0, lines.length - tail));
    const out = [];
    for (const line of slice) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch { /* skip malformed line */ }
    }
    return out;
  } catch {
    return [];
  }
}
