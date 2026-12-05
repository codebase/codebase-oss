/**
 * File Cache — session-scoped LRU for the read_file tool.
 *
 * The agent re-reads the same files turn after turn as it reasons about
 * a build. Each read is a filesystem roundtrip + retokenize. This cache
 * serves reads from memory when the file's mtime hasn't changed.
 *
 * See feature-workspace-optimization.md §5.
 *
 * Lifecycle: one cache instance per build session. Entries keyed by
 * (absPath, mtimeMs). Invalidated on write_file / edit_file / delete.
 */

const DEFAULT_MAX_ENTRIES = 256;
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024; // 16MB per session

export class FileCache {
  constructor({ maxEntries = DEFAULT_MAX_ENTRIES, maxBytes = DEFAULT_MAX_BYTES } = {}) {
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
    this.byteCount = 0;
    // Map preserves insertion order — we use re-insertion for LRU updates.
    this.map = new Map();
    this.stats = { hits: 0, misses: 0, invalidations: 0 };
  }

  /**
   * Fetch a cached read if mtime still matches. Returns null on miss.
   */
  get(absPath, mtimeMs) {
    const entry = this.map.get(absPath);
    if (!entry) {
      this.stats.misses++;
      return null;
    }
    if (entry.mtimeMs !== mtimeMs) {
      // File changed externally (write from another tool, external edit, etc.)
      this.map.delete(absPath);
      this.byteCount -= entry.bytes;
      this.stats.misses++;
      return null;
    }
    // Touch — move to most-recent position.
    this.map.delete(absPath);
    this.map.set(absPath, entry);
    this.stats.hits++;
    return entry.content;
  }

  /**
   * Store a read result. Evicts oldest entries when limits are exceeded.
   */
  set(absPath, mtimeMs, content) {
    const bytes = Buffer.byteLength(content, 'utf-8');
    const existing = this.map.get(absPath);
    if (existing) {
      this.byteCount -= existing.bytes;
      this.map.delete(absPath);
    }
    this.map.set(absPath, { mtimeMs, content, bytes });
    this.byteCount += bytes;
    this.evictIfNeeded();
  }

  /**
   * Invalidate an entry explicitly — callers should invoke this inside
   * write_file / edit_file handlers before the mtime update lands.
   */
  invalidate(absPath) {
    const entry = this.map.get(absPath);
    if (entry) {
      this.map.delete(absPath);
      this.byteCount -= entry.bytes;
      this.stats.invalidations++;
    }
  }

  /**
   * Drop the whole cache — used when the session ends or a scaffold
   * operation resets the project tree wholesale.
   */
  clear() {
    this.map.clear();
    this.byteCount = 0;
  }

  evictIfNeeded() {
    while (
      (this.map.size > this.maxEntries || this.byteCount > this.maxBytes) &&
      this.map.size > 0
    ) {
      // Oldest key is first in insertion order.
      const oldestKey = this.map.keys().next().value;
      const oldest = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      this.byteCount -= oldest.bytes;
    }
  }

  /**
   * Snapshot of hit/miss counters — surfaced to the session log so the
   * build-time metrics on the admin panel can report cache effectiveness.
   */
  snapshotStats() {
    const total = this.stats.hits + this.stats.misses;
    return {
      ...this.stats,
      entries: this.map.size,
      bytes: this.byteCount,
      hitRate: total === 0 ? 0 : this.stats.hits / total,
    };
  }
}

// Map of sessionId → FileCache. Callers may also construct their own
// instance if they want cache lifetime bound to something other than a
// session (e.g. per-test, per-subagent).
const bySession = new Map();

export function getSessionFileCache(sessionId) {
  if (!sessionId) {
    // Anonymous sessions get a fresh cache each time so they can't
    // accidentally share state.
    return new FileCache();
  }
  let cache = bySession.get(sessionId);
  if (!cache) {
    cache = new FileCache();
    bySession.set(sessionId, cache);
  }
  return cache;
}

export function dropSessionFileCache(sessionId) {
  const cache = bySession.get(sessionId);
  if (cache) {
    cache.clear();
    bySession.delete(sessionId);
  }
}
