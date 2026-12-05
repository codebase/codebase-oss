/**
 * Unit tests for chatContextManager (Q-14).
 */
import { describe, it, expect } from 'vitest';
import {
  trimToolResults,
  TRIM_PLACEHOLDER,
  isChatContextManagerEnabled,
} from '../agent/chatContextManager.js';

describe('trimToolResults', () => {
  const bigBody = 'x'.repeat(2000);
  const smallBody = 'ok';

  it('leaves messages alone when under budget', () => {
    const msgs = [
      { role: 'user', content: 'run' },
      { role: 'tool', tool_call_id: 't1', content: smallBody },
    ];
    const out = trimToolResults(msgs, 1000);
    expect(out).toEqual(msgs);
  });

  it('trims the oldest tool result first, keeps the newest intact', () => {
    const msgs = [
      { role: 'tool', tool_call_id: 't1', content: bigBody },
      { role: 'assistant', content: 'ok' },
      { role: 'tool', tool_call_id: 't2', content: bigBody },
    ];
    const out = trimToolResults(msgs, 500);
    expect(out[0].content).toBe(TRIM_PLACEHOLDER(bigBody.length));
    expect(out[0].tool_call_id).toBe('t1'); // structure preserved
    expect(out[2].content).toBe(bigBody); // newest untouched
  });

  it('does not touch non-tool messages', () => {
    const msgs = [
      { role: 'user', content: bigBody },
      { role: 'tool', tool_call_id: 't1', content: bigBody },
      { role: 'tool', tool_call_id: 't2', content: bigBody },
    ];
    const out = trimToolResults(msgs, 100);
    expect(out[0]).toEqual({ role: 'user', content: bigBody });
  });

  it('handles empty/invalid budget gracefully', () => {
    const msgs = [{ role: 'tool', content: 'x' }];
    // @ts-expect-error testing runtime robustness
    expect(trimToolResults(msgs, 'bad')).toEqual(msgs);
    expect(trimToolResults(msgs, -1)).toEqual(msgs);
  });
});

describe('isChatContextManagerEnabled', () => {
  it('is governed by the CHAT_CONTEXT_MANAGER_ENABLED env flag', () => {
    const prior = process.env.CHAT_CONTEXT_MANAGER_ENABLED;
    process.env.CHAT_CONTEXT_MANAGER_ENABLED = 'true';
    expect(isChatContextManagerEnabled()).toBe(true);
    process.env.CHAT_CONTEXT_MANAGER_ENABLED = 'false';
    expect(isChatContextManagerEnabled()).toBe(false);
    delete process.env.CHAT_CONTEXT_MANAGER_ENABLED;
    expect(isChatContextManagerEnabled()).toBe(false);
    if (prior !== undefined) process.env.CHAT_CONTEXT_MANAGER_ENABLED = prior;
  });
});

// ─── ChatContextManager class (Q-14 Tier 0/1) ──────────────────────

import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { ChatContextManager, getOrCreateCtxManager, MAX_CONTEXT_CHARS, MIN_CONTEXT_CHARS } from '../agent/chatContextManager.js';

function mkSession(projectDir = '.') {
  return {
    sessionId: 's1',
    projectDir,
    fileCache: new Map(),
    userWrites: new Map(),
    ctxManager: null,
  };
}

describe('ChatContextManager.prepareContext', () => {
  it('returns the input unchanged when under MAX_CONTEXT_CHARS', () => {
    const mgr = new ChatContextManager(mkSession());
    const messages = [
      { role: 'system', content: 'you are a helpful agent' },
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ];
    const out = mgr.prepareContext(messages);
    expect(out.tier).toBe(0);
    expect(out.collapsed).toBe(false);
    expect(out.messages).toBe(messages);
  });

  it('trims old non-system messages when over budget, keeps the system prompt', () => {
    const mgr = new ChatContextManager(mkSession());
    const big = 'x'.repeat(60_000);
    const messages = [
      { role: 'system', content: 'SYS' },
      { role: 'user',   content: big },
      { role: 'assistant', content: big },
      { role: 'user',   content: big },
      { role: 'assistant', content: big },
      { role: 'user',   content: 'latest' },
    ];
    const out = mgr.prepareContext(messages);
    expect(out.tier).toBe(1);
    expect(out.collapsed).toBe(true);
    // System message must survive.
    expect(out.messages[0].role).toBe('system');
    // The latest user message must survive.
    expect(out.messages[out.messages.length - 1].content).toBe('latest');
    // Something was dropped.
    expect(out.messages.length).toBeLessThan(messages.length);
  });

  it('signals overBudgetAfterTier1 when one message alone exceeds MAX_CONTEXT_CHARS', () => {
    const mgr = new ChatContextManager(mkSession());
    const messages = [
      { role: 'user', content: 'x'.repeat(MAX_CONTEXT_CHARS + 1000) },
    ];
    const out = mgr.prepareContext(messages);
    expect(out.overBudgetAfterTier1).toBe(true);
  });

  it('uses hysteresis — drops to MIN not just back to MAX', () => {
    const mgr = new ChatContextManager(mkSession());
    const chunk = 'y'.repeat(30_000);
    const messages: any[] = [
      { role: 'system', content: 'SYS' },
    ];
    // Build up past MAX_CONTEXT_CHARS with 30k chunks.
    for (let i = 0; i < 8; i++) messages.push({ role: 'user', content: chunk });
    const out = mgr.prepareContext(messages);
    expect(out.tier).toBe(1);
    // Result must come in at or under the MIN target (hysteresis).
    const totalAfter = out.messages
      .filter((m: any) => m.role !== 'system')
      .reduce((s: number, m: any) => s + (typeof m.content === 'string' ? m.content.length : 0), 0);
    expect(totalAfter).toBeLessThanOrEqual(MIN_CONTEXT_CHARS);
  });
});

describe('ChatContextManager.buildRelevantFilesMessage', () => {
  it('returns null when the history already carries a <context_files> block', async () => {
    const mgr = new ChatContextManager(mkSession());
    const msg = await mgr.buildRelevantFilesMessage([
      { role: 'user', content: '<context_files>\n<file path="a">x</file>\n</context_files>' },
    ]);
    expect(msg).toBeNull();
  });

  it('reads the most-recently-touched files from disk into a synthetic user message', async () => {
    const tmp = await fs.promises.mkdtemp(nodePath.join(os.tmpdir(), 'ccm-'));
    await fs.promises.writeFile(nodePath.join(tmp, 'alpha.ts'), 'export const A = 1;');
    await fs.promises.writeFile(nodePath.join(tmp, 'beta.ts'), 'export const B = 2;');

    const session = mkSession(tmp);
    session.fileCache.set('alpha.ts', { content: null, mtime: Date.now() });
    session.fileCache.set('beta.ts',  { content: null, mtime: Date.now() - 1000 });
    const mgr = new ChatContextManager(session);

    const msg = await mgr.buildRelevantFilesMessage([{ role: 'user', content: 'hi' }]);
    expect(msg).not.toBeNull();
    expect(msg!.role).toBe('user');
    expect(msg!.content).toContain('<context_files>');
    expect(msg!.content).toContain('alpha.ts');
    expect(msg!.content).toContain('beta.ts');
    expect((msg as any)._relevantFiles).toBe(true);
  });

  it('returns null when none of the tracked files can be read', async () => {
    const session = mkSession('/nonexistent');
    session.fileCache.set('ghost.ts', { content: null, mtime: Date.now() });
    const mgr = new ChatContextManager(session);
    const msg = await mgr.buildRelevantFilesMessage([{ role: 'user', content: 'hi' }]);
    expect(msg).toBeNull();
  });

  it('extracts file paths from assistant tool_calls (read_file, write_file, edit_file)', async () => {
    const tmp = await fs.promises.mkdtemp(nodePath.join(os.tmpdir(), 'ccm-tc-'));
    await fs.promises.writeFile(nodePath.join(tmp, 'from-agent.ts'), '// agent touched this');
    const mgr = new ChatContextManager(mkSession(tmp));
    const msg = await mgr.buildRelevantFilesMessage([
      { role: 'user', content: 'change the file' },
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          { function: { name: 'read_file', arguments: JSON.stringify({ path: 'from-agent.ts' }) } },
        ],
      },
    ]);
    expect(msg).not.toBeNull();
    expect(msg!.content).toContain('from-agent.ts');
  });
});

describe('ChatContextManager.recordFileTouch', () => {
  it('updates session.fileCache on agent touches', () => {
    const session = mkSession();
    const mgr = new ChatContextManager(session);
    mgr.recordFileTouch('foo.ts');
    expect(session.fileCache.has('foo.ts')).toBe(true);
    expect(session.userWrites.has('foo.ts')).toBe(false);
  });

  it('also updates session.userWrites on user-sourced touches', () => {
    const session = mkSession();
    const mgr = new ChatContextManager(session);
    mgr.recordFileTouch('bar.ts', { source: 'user' });
    expect(session.userWrites.has('bar.ts')).toBe(true);
  });
});

describe('getOrCreateCtxManager', () => {
  it('lazily creates and caches a ChatContextManager on the session', () => {
    const session = mkSession();
    const a = getOrCreateCtxManager(session);
    const b = getOrCreateCtxManager(session);
    expect(a).toBe(b);
    expect(session.ctxManager).toBe(a);
  });

  it('returns null for a missing session', () => {
    expect(getOrCreateCtxManager(null as any)).toBeNull();
  });
});
