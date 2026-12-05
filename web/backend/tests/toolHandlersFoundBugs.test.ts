/**
 * Regression tests for tool-handler bugs found while splitting
 * toolHandlers.js into agent/tools/*.js.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

const guardedFetch = vi.fn();
vi.mock('../agent/urlGuard.js', async (importOriginal) => ({
  ...(await importOriginal<any>()),
  guardedFetch: (...args: any[]) => guardedFetch(...args),
}));

const { createToolHandlers } = await import('../agent/toolHandlers.js');
const { webReadCache } = await import('../agent/tools/search.js');

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-tool-bugs-'));
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe('search_files ripgrep path prefix stripping', () => {
  let binDir: string;
  let savedPath: string | undefined;

  beforeEach(async () => {
    // A stand-in rg that prints one hit under the absolute search path,
    // like real ripgrep does (the search path is the last argv entry).
    binDir = await fs.mkdtemp(path.join(os.tmpdir(), 'fake-rg-'));
    const rg = path.join(binDir, 'rg');
    await fs.writeFile(rg, '#!/bin/sh\nfor last; do :; done\necho "$last/index.html:1:Hello"\n');
    await fs.chmod(rg, 0o755);
    savedPath = process.env.PATH;
    process.env.PATH = `${binDir}${path.delimiter}${savedPath}`;
  });

  afterEach(async () => {
    process.env.PATH = savedPath;
    await fs.rm(binDir, { recursive: true, force: true });
  });

  it('strips a project root containing regex metacharacters', async () => {
    const root = path.join(tempDir, 'proj(1+[x');
    await fs.mkdir(root);
    await fs.writeFile(path.join(root, 'index.html'), 'Hello');
    const out = await createToolHandlers(root).search_files({ pattern: 'Hello', path: '.' });
    expect(out).not.toMatch(/Search error/);
    expect(out).toMatch(/^index\.html:1:Hello$/m);
  });

  it('strips the realpath form of a symlinked root', async () => {
    const real = path.join(tempDir, 'real');
    await fs.mkdir(real);
    await fs.writeFile(path.join(real, 'index.html'), 'Hello');
    const link = path.join(tempDir, 'link');
    await fs.symlink(real, link);
    const out = await createToolHandlers(link).search_files({ pattern: 'Hello', path: '.' });
    expect(out).toMatch(/^index\.html:1:Hello$/m);
    expect(out).not.toContain(tempDir);
  });
});

describe('web_read cache', () => {
  const page = () => ({
    res: { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }) },
    readBody: async () => Buffer.from('<p>page</p>'),
  });

  beforeEach(() => {
    webReadCache.clear();
    guardedFetch.mockReset();
    guardedFetch.mockImplementation(async () => page());
  });

  afterEach(() => vi.useRealTimers());

  it('evicts the least-recently-used entry, not the oldest inserted', async () => {
    const h = createToolHandlers(tempDir, { sessionId: 'lru' });
    const url = (i: number) => `https://example.com/lru-${i}`;
    for (let i = 0; i < 50; i++) await h.web_read({ url: url(i) });
    await h.web_read({ url: url(0) }); // hit: url 0 becomes most recently used
    await h.web_read({ url: url(50) }); // over capacity: evicts url 1
    expect(guardedFetch).toHaveBeenCalledTimes(51);

    await h.web_read({ url: url(0) });
    expect(guardedFetch).toHaveBeenCalledTimes(51);
    await h.web_read({ url: url(1) });
    expect(guardedFetch).toHaveBeenCalledTimes(52);
  });

  it('drops expired entries instead of keeping them around', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const h = createToolHandlers(tempDir, { sessionId: 'ttl' });
    for (let i = 0; i < 10; i++) await h.web_read({ url: `https://example.com/ttl-${i}` });
    expect(webReadCache.size).toBe(10);

    vi.setSystemTime(Date.now() + 16 * 60 * 1000);
    await h.web_read({ url: 'https://example.com/ttl-0' });
    expect(guardedFetch).toHaveBeenCalledTimes(11);
    expect(webReadCache.size).toBe(1);
  });
});

describe('multi_edit malformed entries', () => {
  it.each([null, undefined, 'a.txt', 42, ['a.txt']])('rejects edit entry %j with a clear error', async (entry) => {
    await fs.writeFile(path.join(tempDir, 'a.txt'), 'hello');
    const h = createToolHandlers(tempDir, { enforceReadBeforeEdit: false });
    const out = await h.multi_edit({ edits: [{ path: 'a.txt', old_text: 'hello', new_text: 'bye' }, entry] });
    expect(out).toBe('Error: edit[1] must be an object {path, old_text, new_text, replace_all?}.');
    expect(await fs.readFile(path.join(tempDir, 'a.txt'), 'utf-8')).toBe('hello');
  });
});

describe('long outputs persist to .tool-results like other tools', () => {
  const longLine = (tag: string) => `${tag} ${'x'.repeat(3000)}`;
  const persistedFile = async (out: string) => {
    expect(out).toContain('--- OUTPUT PERSISTED');
    const rel = out.match(/Full output saved to: (\S+)/)?.[1];
    expect(rel).toBeTruthy();
    return fs.readFile(path.join(tempDir, rel!), 'utf-8');
  };

  it('edit_file "old_text not found" preview', async () => {
    const body = Array.from({ length: 40 }, (_, i) => longLine(`line${i}`)).join('\n');
    await fs.writeFile(path.join(tempDir, 'big.txt'), body);
    const h = createToolHandlers(tempDir, { enforceReadBeforeEdit: false });
    const out = await h.edit_file({ path: 'big.txt', old_text: 'absent', new_text: 'y' });
    expect(await persistedFile(out)).toContain('old_text not found in big.txt');
  });

  it('multi_edit report', async () => {
    const body = Array.from({ length: 40 }, (_, i) => longLine(`line${i}`)).join('\n');
    await fs.writeFile(path.join(tempDir, 'big.txt'), body);
    const h = createToolHandlers(tempDir, { enforceReadBeforeEdit: false });
    const out = await h.multi_edit({ edits: [{ path: 'big.txt', old_text: 'absent', new_text: 'y' }] });
    expect(await persistedFile(out)).toContain('## multi_edit results');
  });

  it('search_files results', async () => {
    const body = Array.from({ length: 40 }, (_, i) => longLine(`needle${i}`)).join('\n');
    await fs.writeFile(path.join(tempDir, 'big.txt'), body);
    const out = await createToolHandlers(tempDir).search_files({ pattern: 'needle', path: '.' });
    expect(await persistedFile(out)).toContain('needle39');
  });

  it('web_search results', async () => {
    const { env } = await import('../lib/env.js');
    const savedKey = env.TAVILY_API_KEY;
    env.TAVILY_API_KEY = 'test-key';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({
      results: Array.from({ length: 10 }, (_, i) => ({ title: `r${i}`, url: `https://e.com/${i}`, content: longLine(`hit${i}`) })),
    }), { status: 200, headers: { 'content-type': 'application/json' } }));
    try {
      const out = await createToolHandlers(tempDir).web_search({ query: 'q', max_results: 10 });
      expect(await persistedFile(out)).toContain('hit9');
    } finally {
      fetchSpy.mockRestore();
      env.TAVILY_API_KEY = savedKey;
    }
  });
});
