import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// @ts-ignore - JS module without type declarations
import {
  FileStateCache,
  FileNotReadFirstError,
  FileUnexpectedlyModifiedError,
  PartialViewEditError,
  validateForOverwrite,
  stripBom,
  detectEol,
} from '../agent/fileStateCache.js';
// @ts-ignore - JS module without type declarations
import { createToolHandlers } from '../agent/toolHandlers.js';

/**
 * Phase 2.1 — read-before-edit invariant.
 *
 * FileStateCache + validateForOverwrite let edit/overwrite tools refuse
 * stale-context writes. Default mode is telemetry-only; enforcement turns
 * on with FEATURE_READ_BEFORE_EDIT or the explicit context flag.
 */

describe('FileStateCache — basic record / get / check', () => {
  it('returns "missing" for a path that was never recorded', () => {
    const cache = new FileStateCache();
    expect(cache.check('/nope/never/seen.txt')).toBe('missing');
  });

  it('returns "fresh" immediately after recording an existing file', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fsc-fresh-'));
    try {
      const file = path.join(tmp, 'a.txt');
      await fs.writeFile(file, 'hello');
      const stat = await fs.stat(file);
      const cache = new FileStateCache();
      cache.record({
        path: file,
        content: 'hello',
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hasBOM: false,
        eol: '',
        isPartialView: false,
        storedAt: Date.now(),
      });
      expect(cache.check(file)).toBe('fresh');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('returns "modified" when mtime drifts after the snapshot', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fsc-mod-'));
    try {
      const file = path.join(tmp, 'a.txt');
      await fs.writeFile(file, 'hello');
      const cache = new FileStateCache();
      const stat = await fs.stat(file);
      cache.record({
        path: file,
        content: 'hello',
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hasBOM: false,
        eol: '',
        isPartialView: false,
        storedAt: Date.now(),
      });
      // Mutate file out from under the cache.
      await new Promise((r) => setTimeout(r, 10));
      await fs.writeFile(file, 'hello world');
      expect(cache.check(file)).toBe('modified');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('returns "modified" when the file no longer exists', () => {
    const cache = new FileStateCache();
    cache.record({
      path: '/does/not/exist/file.txt',
      content: '',
      mtimeMs: 1,
      size: 0,
      hasBOM: false,
      eol: '',
      isPartialView: false,
      storedAt: 1,
    });
    expect(cache.check('/does/not/exist/file.txt')).toBe('modified');
  });

  it('invalidate removes the snapshot', () => {
    const cache = new FileStateCache();
    cache.record({
      path: '/x', content: 'a', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1,
    });
    expect(cache.size()).toBe(1);
    cache.invalidate('/x');
    expect(cache.size()).toBe(0);
    expect(cache.check('/x')).toBe('missing');
  });

  it('clear() empties everything', () => {
    const cache = new FileStateCache();
    cache.record({
      path: '/a', content: '1', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1,
    });
    cache.record({
      path: '/b', content: '22', mtimeMs: 1, size: 2, hasBOM: false, eol: '', isPartialView: false, storedAt: 1,
    });
    expect(cache.size()).toBe(2);
    cache.clear();
    expect(cache.size()).toBe(0);
    expect(cache.bytes()).toBe(0);
  });
});

describe('FileStateCache — LRU eviction', () => {
  it('evicts the oldest entry when maxEntries is exceeded', () => {
    const cache = new FileStateCache({ maxEntries: 2 });
    cache.record({ path: '/a', content: 'a', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    cache.record({ path: '/b', content: 'b', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    cache.record({ path: '/c', content: 'c', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    expect(cache.size()).toBe(2);
    expect(cache.check('/a')).toBe('missing');
    expect(cache.get('/b')).toBeDefined();
    expect(cache.get('/c')).toBeDefined();
  });

  it('get() bumps a snapshot to most-recently-used so it survives the next eviction', () => {
    const cache = new FileStateCache({ maxEntries: 2 });
    cache.record({ path: '/a', content: 'a', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    cache.record({ path: '/b', content: 'b', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    cache.get('/a'); // touch /a → most recent
    cache.record({ path: '/c', content: 'c', mtimeMs: 1, size: 1, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    expect(cache.get('/a')).toBeDefined();
    expect(cache.check('/b')).toBe('missing'); // evicted instead of /a
  });

  it('evicts to fit the byte budget', () => {
    const cache = new FileStateCache({ maxEntries: 100, byteBudget: 5 });
    cache.record({ path: '/a', content: 'aaaa', mtimeMs: 1, size: 4, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    cache.record({ path: '/b', content: 'bbbb', mtimeMs: 1, size: 4, hasBOM: false, eol: '', isPartialView: false, storedAt: 1 });
    expect(cache.size()).toBe(1);
    expect(cache.check('/a')).toBe('missing');
  });
});

describe('typed errors', () => {
  it('FileNotReadFirstError carries the path and a tell-the-model message', () => {
    const e = new FileNotReadFirstError('/x/y.ts');
    expect(e.name).toBe('FileNotReadFirstError');
    expect(e.path).toBe('/x/y.ts');
    expect(e.message).toMatch(/read_file/);
    expect(e.message).toContain('/x/y.ts');
  });

  it('FileUnexpectedlyModifiedError tells the model to re-read', () => {
    const e = new FileUnexpectedlyModifiedError('/p');
    expect(e.name).toBe('FileUnexpectedlyModifiedError');
    expect(e.message).toMatch(/changed on disk/i);
    expect(e.message).toMatch(/read it again/i);
  });

  it('PartialViewEditError tells the model to read the full file', () => {
    const e = new PartialViewEditError('/p');
    expect(e.name).toBe('PartialViewEditError');
    expect(e.message).toMatch(/partially read/i);
  });
});

describe('validateForOverwrite', () => {
  it('allows new-file creates when no snapshot exists', () => {
    const cache = new FileStateCache();
    expect(validateForOverwrite('/never/read.ts', cache)).toBeNull();
  });

  it('throws PartialViewEditError when the snapshot was a partial read', () => {
    const cache = new FileStateCache();
    // Use a real path so check() returns "fresh", then trip the partial-view branch.
    const tmpFile = path.join(os.tmpdir(), `fsc-pv-${Date.now()}.txt`);
    fs.writeFile(tmpFile, 'x').then(async () => {
      try {
        const stat = await fs.stat(tmpFile);
        cache.record({
          path: tmpFile,
          content: 'x',
          mtimeMs: stat.mtimeMs,
          size: stat.size,
          hasBOM: false,
          eol: '',
          isPartialView: true,
          range: { startLine: 1, endLine: 1 },
          storedAt: Date.now(),
        });
        expect(() => validateForOverwrite(tmpFile, cache)).toThrow(PartialViewEditError);
      } finally {
        await fs.unlink(tmpFile).catch(() => {});
      }
    });
  });

  it('returns the snapshot when fresh and full', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fsc-ok-'));
    try {
      const file = path.join(tmp, 'a.txt');
      await fs.writeFile(file, 'hi');
      const stat = await fs.stat(file);
      const cache = new FileStateCache();
      cache.record({
        path: file,
        content: 'hi',
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hasBOM: false,
        eol: '',
        isPartialView: false,
        storedAt: Date.now(),
      });
      const snap = validateForOverwrite(file, cache);
      expect(snap.content).toBe('hi');
      expect(snap.path).toBe(await fs.realpath(file));
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('throws FileUnexpectedlyModifiedError when mtime drifts post-snapshot', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'fsc-drift-'));
    try {
      const file = path.join(tmp, 'a.txt');
      await fs.writeFile(file, 'before');
      const stat = await fs.stat(file);
      const cache = new FileStateCache();
      cache.record({
        path: file,
        content: 'before',
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        hasBOM: false,
        eol: '',
        isPartialView: false,
        storedAt: Date.now(),
      });
      await new Promise((r) => setTimeout(r, 10));
      await fs.writeFile(file, 'after');
      expect(() => validateForOverwrite(file, cache)).toThrow(FileUnexpectedlyModifiedError);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});

describe('stripBom / detectEol helpers', () => {
  it('strips a UTF-8 BOM and reports its presence', () => {
    const result = stripBom('﻿foo bar');
    expect(result.content).toBe('foo bar');
    expect(result.hasBOM).toBe(true);
  });

  it('passes content through unchanged when there is no BOM', () => {
    const result = stripBom('no bom here');
    expect(result.content).toBe('no bom here');
    expect(result.hasBOM).toBe(false);
  });

  it('detectEol returns "\\n" for unix line endings', () => {
    expect(detectEol('a\nb\nc')).toBe('\n');
  });

  it('detectEol returns "\\r\\n" for windows line endings', () => {
    expect(detectEol('a\r\nb\r\nc')).toBe('\r\n');
  });

  it('detectEol returns "" when the content has no newline', () => {
    expect(detectEol('single line')).toBe('');
  });
});

describe('toolHandlers integration — telemetry-only mode (default)', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'th-telem-'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('lets edit_file proceed without a prior read when not enforcing', async () => {
    const file = path.join(tmp, 'a.txt');
    await fs.writeFile(file, 'hello world');
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: false });
    const out = await tools.edit_file({ path: 'a.txt', old_text: 'hello', new_text: 'goodbye' });
    expect(out).toMatch(/Edited a\.txt/);
    expect(await fs.readFile(file, 'utf-8')).toBe('goodbye world');
  });

  it('records a snapshot via read_file even when not enforcing', async () => {
    const file = path.join(tmp, 'a.txt');
    await fs.writeFile(file, 'snapshotted');
    const cache = new FileStateCache();
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: false, fileStateCache: cache });
    await tools.read_file({ path: 'a.txt' });
    expect(cache.check(file)).toBe('fresh');
  });
});

describe('toolHandlers integration — enforcing mode', () => {
  let tmp: string;
  let cache: any;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'th-enforce-'));
    cache = new FileStateCache();
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('rejects edit_file on an unread file', async () => {
    const file = path.join(tmp, 'a.txt');
    await fs.writeFile(file, 'hello');
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    const out = await tools.edit_file({ path: 'a.txt', old_text: 'hello', new_text: 'bye' });
    expect(out).toMatch(/Error/);
    expect(out).toMatch(/was not read in this turn/);
    // File should remain unchanged.
    expect(await fs.readFile(file, 'utf-8')).toBe('hello');
  });

  it('allows edit_file after read_file recorded the snapshot', async () => {
    const file = path.join(tmp, 'a.txt');
    await fs.writeFile(file, 'hello there');
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    await tools.read_file({ path: 'a.txt' });
    const out = await tools.edit_file({ path: 'a.txt', old_text: 'hello', new_text: 'howdy' });
    expect(out).toMatch(/Edited a\.txt/);
    expect(await fs.readFile(file, 'utf-8')).toBe('howdy there');
  });

  it('allows an exact edit_file replacement after a fresh partial read', async () => {
    const file = path.join(tmp, 'a.txt');
    const big = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    await fs.writeFile(file, big);
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    // Read only lines 1-10 → isPartialView=true
    await tools.read_file({ path: 'a.txt', offset: 1, limit: 10 });
    const out = await tools.edit_file({
      path: 'a.txt',
      old_text: 'line 4\nline 5\nline 6',
      new_text: 'line 4\nLINE 5\nline 6',
    });
    expect(out).toMatch(/Edited a\.txt/);
    expect(await fs.readFile(file, 'utf-8')).toContain('LINE 5');
  });

  it('allows exact multi_edit replacements after fresh covering partial reads', async () => {
    const file = path.join(tmp, 'a.txt');
    const big = Array.from({ length: 200 }, (_, i) => `line ${i}`).join('\n');
    await fs.writeFile(file, big);
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    await tools.read_file({ path: 'a.txt', offset: 155, limit: 30 });

    const out = await tools.multi_edit({
      edits: [
        { path: 'a.txt', old_text: 'line 159', new_text: 'LINE 159' },
        { path: 'a.txt', old_text: 'line 178', new_text: 'LINE 178' },
      ],
    });

    expect(out).toMatch(/2 ok, 0 failed/);
    const written = await fs.readFile(file, 'utf-8');
    expect(written).toContain('LINE 159');
    expect(written).toContain('LINE 178');
  });

  it('rejects multi_edit edits to an un-read file while letting others proceed', async () => {
    // multi_edit is per-file atomic: failed files don't take down successful
    // ones. The b.txt edit should error with "not read"; a.txt was read and
    // proceeds normally.
    const fileA = path.join(tmp, 'a.txt');
    const fileB = path.join(tmp, 'b.txt');
    await fs.writeFile(fileA, 'aaa');
    await fs.writeFile(fileB, 'bbb');
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    await tools.read_file({ path: 'a.txt' });
    const out = await tools.multi_edit({
      edits: [
        { path: 'a.txt', old_text: 'aaa', new_text: 'AAA' },
        { path: 'b.txt', old_text: 'bbb', new_text: 'BBB' },
      ],
    });
    expect(out).toMatch(/b\.txt/);
    expect(out).toMatch(/was not read/i);
    expect(await fs.readFile(fileA, 'utf-8')).toBe('AAA');
    expect(await fs.readFile(fileB, 'utf-8')).toBe('bbb');
  });

  it('lets write_file create a brand-new file without a prior read', async () => {
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    const out = await tools.write_file({ path: 'fresh.txt', content: 'hello' });
    expect(out).toMatch(/Created fresh\.txt/);
    expect(await fs.readFile(path.join(tmp, 'fresh.txt'), 'utf-8')).toBe('hello');
  });

  it('rejects write_file when overwriting an existing un-read file', async () => {
    const file = path.join(tmp, 'a.txt');
    await fs.writeFile(file, 'original');
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    const out = await tools.write_file({ path: 'a.txt', content: 'replaced' });
    expect(out).toMatch(/Error/);
    expect(out).toMatch(/was not read/i);
    expect(await fs.readFile(file, 'utf-8')).toBe('original');
  });

  it('lets a follow-up edit work without re-reading after a write', async () => {
    // Tests the recordSnapshot-after-write behaviour: write → edit
    // should succeed even though no read happened after the write.
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    await tools.write_file({ path: 'fresh.txt', content: 'first content' });
    const out = await tools.edit_file({ path: 'fresh.txt', old_text: 'first', new_text: 'second' });
    expect(out).toMatch(/Edited fresh\.txt/);
    expect(await fs.readFile(path.join(tmp, 'fresh.txt'), 'utf-8')).toBe('second content');
  });

  it('rejects edit_file when the file changed on disk between read and edit', async () => {
    const file = path.join(tmp, 'a.txt');
    await fs.writeFile(file, 'before');
    const tools = createToolHandlers(tmp, { enforceReadBeforeEdit: true, fileStateCache: cache });
    await tools.read_file({ path: 'a.txt' });
    // Drift the file behind the agent's back.
    await new Promise((r) => setTimeout(r, 10));
    await fs.writeFile(file, 'changed externally');
    const out = await tools.edit_file({ path: 'a.txt', old_text: 'before', new_text: 'after' });
    expect(out).toMatch(/Error/);
    expect(out).toMatch(/changed on disk/i);
  });
});
