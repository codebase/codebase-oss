import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const sessions = vi.hoisted(() => new Map<string, any>());
vi.mock('../agent/sessionManager.js', () => ({
  getSession: (id: string) => sessions.get(id),
  persistSession: vi.fn().mockResolvedValue(undefined),
}));

import {
  attemptDiff,
  findPreservedAttempt,
  isAttemptRef,
  preserveFailedAttempt,
  recordPreservedAttempt,
  restoreAttempt,
} from '../agent/attemptBranch.js';
import { handleAttemptDiff, handleRestoreAttempt } from '../ws/attemptHandlers.js';

let dir: string;

function git(...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf-8' }).trim();
}

function fakeWs() {
  const sent: any[] = [];
  return { readyState: 1, send: (m: string) => sent.push(JSON.parse(m)), sent };
}

beforeEach(async () => {
  dir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'attempt-branch-')));
  git('init', '-q', '-b', 'main');
  await fs.writeFile(path.join(dir, 'page.html'), '<h1>good</h1>\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'good');
  sessions.clear();
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

async function failedFollowUp() {
  const base = git('rev-parse', 'HEAD');
  await fs.writeFile(path.join(dir, 'page.html'), '<h1>new pricing</h1>\n');
  await fs.writeFile(path.join(dir, 'pricing.html'), '<p>plans</p>\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'build');
  await fs.writeFile(path.join(dir, 'pricing.html'), '<p>plans, repaired</p>\n');
  const attempt = preserveFailedAttempt({
    projectDir: dir,
    baseCommit: base,
    warnings: ['Browser preview check failed: browser-runtime-error — x is not defined\nstack'],
    now: 1790000000000,
  });
  git('reset', '--hard', '-q', base);
  return { base, attempt };
}

describe('preserveFailedAttempt', () => {
  it('keeps the failed attempt, including uncommitted repair edits, on an attempt branch', async () => {
    const { base, attempt } = await failedFollowUp();
    expect(attempt).toMatchObject({ ref: 'attempt/1790000000000', baseCommit: base, fileCount: 2 });
    expect(attempt!.files).toEqual([
      { status: 'M', path: 'page.html' },
      { status: 'A', path: 'pricing.html' },
    ]);
    expect(attempt!.summary).toBe('2 files changed; validation stopped on: Browser preview check failed: browser-runtime-error — x is not defined');
    expect(git('show', `${attempt!.ref}:pricing.html`)).toBe('<p>plans, repaired</p>');
    expect(await fs.readFile(path.join(dir, 'page.html'), 'utf-8')).toBe('<h1>good</h1>\n');
    expect(attemptDiff(dir, attempt!).patch).toContain('+<h1>new pricing</h1>');
  });

  it('preserves nothing when the attempt changed nothing', () => {
    const base = git('rev-parse', 'HEAD');
    expect(preserveFailedAttempt({ projectDir: dir, baseCommit: base })).toBeNull();
    expect(preserveFailedAttempt({ projectDir: dir, baseCommit: null as any })).toBeNull();
  });
});

describe('restoreAttempt', () => {
  it('makes the attempt the current project when nothing moved since the rollback', async () => {
    const { attempt } = await failedFollowUp();
    expect(restoreAttempt(dir, attempt!)).toEqual({ ok: true });
    expect(git('rev-parse', 'HEAD')).toBe(attempt!.commit);
    expect(await fs.readFile(path.join(dir, 'pricing.html'), 'utf-8')).toBe('<p>plans, repaired</p>\n');
  });

  it('refuses once later work exists, so a restore never discards it', async () => {
    const { attempt } = await failedFollowUp();
    await fs.writeFile(path.join(dir, 'page.html'), '<h1>later edit</h1>\n');
    git('commit', '-qam', 'later');
    expect(restoreAttempt(dir, attempt!)).toEqual({ ok: false, reason: 'project-changed' });
    expect(await fs.readFile(path.join(dir, 'page.html'), 'utf-8')).toBe('<h1>later edit</h1>\n');
  });
});

describe('attempt refs', () => {
  it('accepts only refs this session recorded', async () => {
    const { attempt } = await failedFollowUp();
    const session: any = {};
    recordPreservedAttempt(session, attempt);
    expect(findPreservedAttempt(session, attempt!.ref)).toBe(attempt);
    expect(findPreservedAttempt(session, 'attempt/1')).toBeNull();
    expect(findPreservedAttempt(session, 'main')).toBeNull();
    expect(isAttemptRef('attempt/1790000000000; rm -rf /')).toBe(false);
  });
});

describe('attempt WS actions', () => {
  it('restores a preserved attempt and tells every client', async () => {
    const { attempt } = await failedFollowUp();
    const ws = fakeWs();
    const session: any = { sessionId: 's1', projectId: 'p1', projectDir: dir, state: 'idle', wsClients: new Set([ws]) };
    recordPreservedAttempt(session, attempt);
    sessions.set('s1', session);
    const refreshPreview = vi.fn().mockResolvedValue({ ok: true });
    await handleRestoreAttempt(ws, { ref: attempt!.ref }, 's1', { refreshPreview });
    expect(refreshPreview).toHaveBeenCalledOnce();
    expect(ws.sent.at(-1)).toMatchObject({ type: 'attempt-restored', ref: attempt!.ref, commit: attempt!.commit, previewOk: true });
    expect(session.preservedAttempts).toEqual([]);
  });

  it('refuses to restore while a build is running', async () => {
    const { attempt } = await failedFollowUp();
    const ws = fakeWs();
    const session: any = { sessionId: 's1', projectDir: dir, state: 'running' };
    recordPreservedAttempt(session, attempt);
    sessions.set('s1', session);
    await handleRestoreAttempt(ws, { ref: attempt!.ref }, 's1');
    expect(ws.sent.at(-1).type).toBe('error');
    expect(git('rev-parse', 'HEAD')).toBe(attempt!.baseCommit);
  });

  it('returns the diff for a preserved attempt and rejects unknown refs', async () => {
    const { attempt } = await failedFollowUp();
    const ws = fakeWs();
    const session: any = { sessionId: 's1', projectDir: dir };
    recordPreservedAttempt(session, attempt);
    sessions.set('s1', session);
    handleAttemptDiff(ws, { ref: attempt!.ref }, 's1');
    expect(ws.sent.at(-1)).toMatchObject({ type: 'attempt-diff', ref: attempt!.ref, truncated: false });
    expect(ws.sent.at(-1).patch).toContain('pricing.html');
    handleAttemptDiff(ws, { ref: 'attempt/42424242424' }, 's1');
    expect(ws.sent.at(-1).type).toBe('error');
  });
});
