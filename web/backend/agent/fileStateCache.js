/**
 * Read-before-edit invariant — FileStateCache.
 *
 * Tracks file snapshots taken via read_file (and write_file/edit_file)
 * during a build session. Edit and overwrite tools call
 * {@link validateForOverwrite} before writing, which throws typed errors
 * when the model's context has drifted from disk:
 *
 *   - missing snapshot   → FileNotReadFirstError ("read it first")
 *   - mtime/size drift   → FileUnexpectedlyModifiedError ("read it again")
 *   - partial-view read  → PartialViewEditError ("read the full file")
 *
 * Ported from codebase-cli v2 (`src/tools/file-state-cache.ts` +
 * `src/tools/file-ops.ts`). Shape kept aligned so the eventual shared
 * TS module is a drop-in.
 *
 * Default behaviour is OFF — the toolHandlers wiring gates enforcement
 * behind FEATURE_READ_BEFORE_EDIT so existing builds keep working until
 * the operator opts in. Snapshots are recorded either way so we can
 * measure how often this would have caught a stale-context edit before
 * flipping the flag globally.
 */

import { statSync, existsSync, readdirSync, readFileSync, realpathSync } from 'fs';
import path from 'path';

/**
 * @typedef {object} FileSnapshot
 * @property {string} path        - Absolute, normalized path.
 * @property {string} content     - Decoded text content, BOM stripped.
 * @property {number} mtimeMs     - Stat mtime in ms when we read it.
 * @property {number} size        - File size in bytes when we read it.
 * @property {boolean} hasBOM     - Whether the original bytes started with a UTF-8 BOM.
 * @property {"\n"|"\r\n"|""} eol - Detected newline.
 * @property {boolean} isPartialView - True if read used offset/limit; partial views can't be edited safely.
 * @property {{startLine:number,endLine:number}} [range] - 1-based inclusive range for partial views.
 * @property {number} storedAt    - Wall-clock when we recorded this snapshot.
 */

/**
 * @typedef {object} FileStateCacheConfig
 * @property {number} [maxEntries=100]   - Max distinct files cached.
 * @property {number} [byteBudget=25000000] - Max bytes of cached content before LRU eviction.
 */

/** @type {"fresh"|"modified"|"missing"} */

/**
 * LRU cache of read file states. Map iteration order in JS is insertion
 * order, which we abuse for LRU: every `get`/`record` re-inserts to push
 * the entry to the tail; eviction takes from the head.
 */
export class FileStateCache {
  /** @param {FileStateCacheConfig} [config] */
  constructor(config = {}) {
    /** @type {Map<string, FileSnapshot>} */
    this._snapshots = new Map();
    this._bytesStored = 0;
    this._maxEntries = config.maxEntries ?? 100;
    this._byteBudget = config.byteBudget ?? 25_000_000;
  }

  /** @param {FileSnapshot} snapshot */
  record(snapshot) {
    const key = normalizeCachePath(snapshot.path);
    const existing = this._snapshots.get(key);
    if (existing) {
      this._bytesStored -= byteSize(existing.content);
      this._snapshots.delete(key);
    }
    const stored = { ...snapshot, path: key };
    this._snapshots.set(key, stored);
    this._bytesStored += byteSize(snapshot.content);
    this._evictIfNeeded();
  }

  /**
   * @param {string} filePath
   * @returns {FileSnapshot|undefined}
   */
  get(filePath) {
    const key = normalizeCachePath(filePath);
    const snapshot = this._snapshots.get(key);
    if (snapshot) {
      this._snapshots.delete(key);
      this._snapshots.set(key, snapshot);
    }
    return snapshot;
  }

  /** @param {string} filePath */
  invalidate(filePath) {
    const key = normalizeCachePath(filePath);
    const existing = this._snapshots.get(key);
    if (existing) {
      this._bytesStored -= byteSize(existing.content);
      this._snapshots.delete(key);
    }
  }

  /**
   * Compare cached state to disk:
   *   - "fresh": cache hit and mtime+size match; edit can proceed
   *   - "modified": cache hit but mtime/size drifted (or file gone); caller must re-read
   *   - "missing": no cached snapshot; caller must read first
   *
   * @param {string} filePath
   * @returns {"fresh"|"modified"|"missing"}
   */
  check(filePath) {
    const snapshot = this.get(filePath);
    if (!snapshot) return 'missing';
    try {
      const stat = statSync(snapshot.path);
      if (stat.mtimeMs !== snapshot.mtimeMs || stat.size !== snapshot.size) {
        return 'modified';
      }
      return 'fresh';
    } catch {
      return 'modified';
    }
  }

  /**
   * Seed the cache with every file under `dir` so the overwrite guard
   * treats them as "already read". Used after scaffold cloning — the
   * model inherits these files and should be allowed to overwrite them
   * without an explicit read_file first.
   */
  seedFromDirectory(dir) {
    const SKIP = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'out']);
    const walk = (d) => {
      let entries;
      try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (e.name.startsWith('.') && e.name !== '.gitignore') continue;
        if (SKIP.has(e.name)) continue;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { walk(full); continue; }
        if (!e.isFile()) continue;
        try {
          const stat = statSync(full);
          if (stat.size > 500_000) continue;
          const content = readFileSync(full, 'utf-8');
          this.record({
            path: full,
            content,
            mtimeMs: stat.mtimeMs,
            size: stat.size,
            hasBOM: false,
            eol: content.includes('\r\n') ? '\r\n' : '\n',
            isPartialView: false,
            storedAt: Date.now(),
          });
        } catch { /* skip binary/unreadable */ }
      }
    };
    walk(dir);
  }

  size() { return this._snapshots.size; }
  bytes() { return this._bytesStored; }
  clear() {
    this._snapshots.clear();
    this._bytesStored = 0;
  }

  _evictIfNeeded() {
    while (
      (this._snapshots.size > this._maxEntries || this._bytesStored > this._byteBudget)
      && this._snapshots.size > 0
    ) {
      const oldestKey = this._snapshots.keys().next().value;
      if (!oldestKey) return;
      const snap = this._snapshots.get(oldestKey);
      if (snap) this._bytesStored -= byteSize(snap.content);
      this._snapshots.delete(oldestKey);
    }
  }
}

function byteSize(s) {
  return Buffer.byteLength(s ?? '', 'utf8');
}

function normalizeCachePath(filePath) {
  const resolved = path.resolve(filePath);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

// ─── Typed errors ────────────────────────────────────────────────────────

export class FileNotReadFirstError extends Error {
  /** @param {string} filePath */
  constructor(filePath) {
    super(`${filePath} was not read in this turn. Use read_file before edit_file or write_file.`);
    this.name = 'FileNotReadFirstError';
    this.path = filePath;
  }
}

export class FileUnexpectedlyModifiedError extends Error {
  /** @param {string} filePath */
  constructor(filePath) {
    super(`${filePath} changed on disk since I last read it. Read it again before editing.`);
    this.name = 'FileUnexpectedlyModifiedError';
    this.path = filePath;
  }
}

export class PartialViewEditError extends Error {
  /** @param {string} filePath */
  constructor(filePath) {
    super(
      `${filePath} was only partially read (offset/limit). ` +
      'Read the full file before editing, or use a read range that covers ' +
      'the lines you intend to change.',
    );
    this.name = 'PartialViewEditError';
    this.path = filePath;
  }
}

/**
 * Validate a file is safe to overwrite.
 *
 * Throws one of FileNotReadFirstError / FileUnexpectedlyModifiedError /
 * PartialViewEditError when the cache says the model's context has drifted
 * from disk; returns the cached snapshot when it's safe to proceed.
 *
 * @param {string} absPath - Absolute, normalised path
 * @param {FileStateCache} cache
 * @returns {FileSnapshot}
 */
export function validateForOverwrite(absPath, cache) {
  const status = cache.check(absPath);
  if (status === 'missing') {
    // "Missing from cache" means EITHER the file doesn't exist yet (a
    // new-file create, which is fine — there's nothing to read) OR the
    // file exists on disk but the model never read it (which is what
    // this guard exists to catch). Disambiguate via a disk check so
    // new file creates aren't blocked. The guard's invariant is
    // "don't overwrite something you haven't seen"; if there's
    // nothing to overwrite, the invariant is trivially satisfied.
    if (!existsSync(absPath)) return null;
    throw new FileNotReadFirstError(absPath);
  }
  if (status === 'modified') throw new FileUnexpectedlyModifiedError(absPath);

  const snap = cache.get(absPath);
  if (!snap) throw new FileNotReadFirstError(absPath);
  if (snap.isPartialView) throw new PartialViewEditError(absPath);
  return snap;
}

// ─── Helpers used by tool handlers ───────────────────────────────────────

/**
 * Strip a UTF-8 BOM if present.
 * @param {string} content
 * @returns {{content:string, hasBOM:boolean}}
 */
export function stripBom(content) {
  if (typeof content === 'string' && content.charCodeAt(0) === 0xfeff) {
    return { content: content.slice(1), hasBOM: true };
  }
  return { content, hasBOM: false };
}

/**
 * Detect the dominant line-ending style of a file.
 * Empty string for files with no newline.
 * @param {string} content
 * @returns {"\n"|"\r\n"|""}
 */
export function detectEol(content) {
  if (typeof content !== 'string') return '';
  const idx = content.indexOf('\n');
  if (idx === -1) return '';
  return idx > 0 && content[idx - 1] === '\r' ? '\r\n' : '\n';
}
