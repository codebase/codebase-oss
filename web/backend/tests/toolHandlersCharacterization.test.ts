/**
 * Tool Handlers — characterization tests
 *
 * Pins the current observable behaviour (return strings, side effects) of
 * tools that had little direct coverage: planning/task/memory tools, the
 * web tools and their per-session read cache, list_files, and execute's
 * argument validation. These exist so moving the handlers between modules
 * is provably behaviour-preserving.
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
const { env } = await import('../lib/env.js');

let tempDir: string;

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-tool-char-'));
  guardedFetch.mockReset();
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

describe('session-bound tools without a session', () => {
  it('refuses with a per-tool message', async () => {
    const h = createToolHandlers(tempDir);
    expect(await h.task_create({ subject: 'x' })).toBe('Error: task_create is unavailable outside a build session.');
    expect(await h.task_update({ taskId: 't1' })).toBe('Error: task_update is unavailable outside a build session.');
    expect(await h.task_list()).toBe('Error: task_list is unavailable outside a build session.');
    expect(await h.propose_plan({ plan: 'x' })).toBe('Error: propose_plan is unavailable outside a build session.');
    expect(await h.ask_user({ question: 'q', options: ['a', 'b'] })).toBe('Error: ask_user is unavailable outside a build session.');
  });
});

describe('task tools', () => {
  it('creates, updates and lists tasks on the session', async () => {
    const session: any = {};
    const sendAll = vi.fn();
    const h = createToolHandlers(tempDir, { session, sendAll });
    expect(await h.task_list()).toBe('No build tasks yet.');
    expect(await h.task_create({ subject: 'Build header' })).toBe('Created task t1: Build header');
    expect(await h.task_update({ taskId: 't1', status: 'in_progress' }))
      .toBe('Updated task t1 (pending -> in_progress): Build header');
    const listed = JSON.parse(await h.task_list());
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: 't1', subject: 'Build header', status: 'in_progress' });
    expect(sendAll).toHaveBeenCalled();
  });
});

describe('propose_plan', () => {
  it('rejects an empty plan', async () => {
    const h = createToolHandlers(tempDir, { session: {} });
    expect(await h.propose_plan({ plan: '   ' })).toBe('Error: propose_plan requires a non-empty markdown plan.');
  });

  it('stores the plan, writes plan.md and emits plan-generated', async () => {
    const session: any = { projectDir: tempDir };
    const sendAll = vi.fn();
    const h = createToolHandlers(tempDir, { session, sendAll, projectId: 'proj-1' });
    const out = await h.propose_plan({ title: 'My plan', plan: '  1. Do it  ' });
    expect(out).toBe('Plan shared with the user (Plan tab) and saved to plan.md. Continue with the implementation now; do not wait. Map your task_create tasks to these steps.');
    expect(session.currentPlan).toBe('1. Do it');
    expect(await fs.readFile(path.join(tempDir, 'plan.md'), 'utf-8')).toBe('1. Do it');
    expect(sendAll).toHaveBeenCalledWith('plan-generated', {
      markdown: '1. Do it', projectId: 'proj-1', title: 'My plan', source: 'agent',
    });
  });
});

describe('save_memory', () => {
  it('validates description/body and caps body length', async () => {
    const h = createToolHandlers(tempDir, { session: {} });
    expect(await h.save_memory({ description: '', body: 'x' }))
      .toBe('Error: save_memory needs a short description and a non-empty body.');
    expect(await h.save_memory({ description: 'd', body: 'x'.repeat(2001) }))
      .toBe('Error: memory body is 2001 chars — keep memories under 2000. Save the durable insight, not a transcript.');
  });

  it('reports missing project/user bindings', async () => {
    const h = createToolHandlers(tempDir, { session: {} });
    expect(await h.save_memory({ description: 'd', body: 'b' }))
      .toBe('Could not save: no project directory bound.');
    expect(await h.save_memory({ scope: 'user', description: 'd', body: 'b' }))
      .toBe('Could not save: no user identity and no project to fall back to.');
  });

  it('saves project memory when a project directory is bound', async () => {
    const h = createToolHandlers(tempDir, { session: { projectDir: tempDir } });
    expect(await h.save_memory({ description: 'Use tabs', body: 'The user prefers tabs.' }))
      .toBe('Saved to this project\'s memory: "Use tabs".');
  });
});

describe('list_files', () => {
  it('lists directories first, then files, and globs with a count', async () => {
    await fs.mkdir(path.join(tempDir, 'src'));
    await fs.writeFile(path.join(tempDir, 'b.txt'), 'b');
    await fs.writeFile(path.join(tempDir, 'src', 'a.js'), 'a');
    const h = createToolHandlers(tempDir);
    expect(await h.list_files({})).toBe('Contents of . (2 entries):\n\n  [dir]  src\n  [file] b.txt');
    expect(await h.list_files({ pattern: '**/*.js' })).toBe('1 files matching "**/*.js" in .:\n\nsrc/a.js');
    expect(await h.list_files({ pattern: '*.none' })).toBe('No files matching "*.none" in .');
    expect(await h.list_files({ path: 'missing' })).toBe('Error: Directory not found: missing');
    expect(await h.list_files({ path: 'CONVERSATION.md' }))
      .toBe('Error: "CONVERSATION.md" is an agent transcript, not app source. Search the actual app source instead.');
  });
});

describe('web_search', () => {
  it('validates the query', async () => {
    const h = createToolHandlers(tempDir);
    expect(await h.web_search({ query: '' })).toBe('Error: "query" parameter is required and must be a string.');
  });

  it.skipIf(!!env.TAVILY_API_KEY)('reports a missing API key', async () => {
    const h = createToolHandlers(tempDir);
    expect(await h.web_search({ query: 'x' })).toBe('Error: TAVILY_API_KEY not configured. Web search is unavailable.');
  });
});

describe('web_read', () => {
  const okPage = (html: string) => ({
    res: { ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html' }) },
    readBody: async () => Buffer.from(html),
  });

  it('validates the url', async () => {
    const h = createToolHandlers(tempDir);
    expect(await h.web_read({ url: '' })).toBe('Error: "url" parameter is required and must be a string.');
    expect(await h.web_read({ url: 'ftp://x' })).toBe('Error: URL must start with http:// or https://');
  });

  it('converts HTML to markdown and caches per session', async () => {
    guardedFetch.mockResolvedValue(okPage('<h1>Hello</h1><script>x()</script><p>World</p>'));
    const url = `https://example.com/char-${Date.now()}`;
    const a = createToolHandlers(tempDir, { sessionId: 'char-a' });
    const first = await a.web_read({ url });
    expect(first).toBe(`# ${url}\n\n# Hello\n\nWorld`);
    expect(await a.web_read({ url })).toBe(first);
    expect(guardedFetch).toHaveBeenCalledTimes(1);

    // The cache outlives a handler set but is keyed by session.
    const a2 = createToolHandlers(tempDir, { sessionId: 'char-a' });
    expect(await a2.web_read({ url })).toBe(first);
    expect(guardedFetch).toHaveBeenCalledTimes(1);
    const b = createToolHandlers(tempDir, { sessionId: 'char-b' });
    await b.web_read({ url });
    expect(guardedFetch).toHaveBeenCalledTimes(2);
  });

  it('reports HTTP errors and non-text content', async () => {
    const h = createToolHandlers(tempDir, { sessionId: 'char-err' });
    guardedFetch.mockResolvedValueOnce({ res: { ok: false, status: 404, headers: new Headers() }, readBody: async () => Buffer.from('') });
    expect(await h.web_read({ url: 'https://example.com/404' })).toBe('Error: HTTP 404 fetching https://example.com/404');
    guardedFetch.mockResolvedValueOnce({ res: { ok: true, status: 200, headers: new Headers({ 'content-type': 'image/png' }) }, readBody: async () => Buffer.from('') });
    expect(await h.web_read({ url: 'https://example.com/img' }))
      .toBe('Error: URL returned non-text content (image/png). web_read only handles HTML/text pages.');
  });
});

describe('execute', () => {
  it('validates the code argument', async () => {
    const h = createToolHandlers(tempDir);
    expect(await h.execute({ code: '' })).toBe('Error: "code" parameter is required and must be a string.');
    expect(await h.execute({ code: 42 as any })).toBe('Error: "code" parameter is required and must be a string.');
  });
});
