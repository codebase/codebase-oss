/**
 * rollbackAndReturn resets the tree with `git reset --hard <hash>`. The hash
 * comes from session state, so it must be validated and never reach a shell.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

vi.mock('../agent/attemptBranch.js', () => ({
  preserveFailedAttempt: vi.fn(() => null),
  recordPreservedAttempt: vi.fn(),
}));

const preview = vi.hoisted(() => ({ restorePreviewAfterRollback: vi.fn(async () => null as any) }));
vi.mock('../agent/repair/preview.js', () => preview);

// @ts-expect-error — plain JS module
const { rollbackAndReturn } = await import('../agent/repair/rollback.js');

let dir: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' }).trim();

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repair-rollback-'));
  git('init', '-q');
  git('config', 'user.name', 't');
  git('config', 'user.email', 't@t');
  await fs.writeFile(path.join(dir, 'a.txt'), 'v1');
  git('add', '-A');
  git('commit', '-qm', 'one');
  await fs.writeFile(path.join(dir, 'a.txt'), 'v2');
  git('commit', '-qam', 'two');
  await fs.writeFile(path.join(dir, 'a.txt'), 'v3');
  git('commit', '-qam', 'three');
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

function followUpState(safeCommitHash: string) {
  return {
    session: { sessionId: 's' },
    sendAll: () => {},
    isFollowUp: true,
    projectDir: dir,
    projectId: 'p',
    safeCommitHash,
    repairAttempt: 1,
  };
}

describe('rollbackAndReturn follow-up reset', () => {
  it('resets to a valid commit hash', async () => {
    const first = git('rev-list', '--max-parents=0', 'HEAD');
    await rollbackAndReturn(followUpState(first), [], ['w']);
    expect(git('rev-parse', 'HEAD')).toBe(first);
  });

  it('accepts an abbreviated hash', async () => {
    const first = git('rev-list', '--max-parents=0', 'HEAD');
    await rollbackAndReturn(followUpState(first.slice(0, 7)), [], ['w']);
    expect(git('rev-parse', 'HEAD')).toBe(first);
  });

  it('never runs a shell-injected hash and falls back to a one-commit rollback', async () => {
    const head = git('rev-parse', 'HEAD~1');
    await rollbackAndReturn(followUpState('HEAD; touch PWNED'), [], ['w']);
    await expect(fs.access(path.join(dir, 'PWNED'))).rejects.toThrow();
    expect(git('rev-parse', 'HEAD')).toBe(head);
  });

  it('rejects a ref name that is not a hex commit hash', async () => {
    const head = git('rev-parse', 'HEAD~1');
    await rollbackAndReturn(followUpState('HEAD~2'), [], ['w']);
    expect(git('rev-parse', 'HEAD')).toBe(head);
  });
});

describe('rollbackAndReturn best initial candidate', () => {
  function initialState(bestHash: string) {
    return {
      session: { sessionId: 's' },
      sendAll: () => {},
      isFollowUp: false,
      projectDir: dir,
      projectId: 'p',
      safeCommitHash: null,
      repairAttempt: 2,
      bestInitialCandidate: { hash: bestHash, warningCount: 1, warnings: ['best warning'] },
    };
  }

  it('rebuilds the preview output from the restored tree', async () => {
    preview.restorePreviewAfterRollback.mockResolvedValueOnce({ ok: true });
    const best = git('rev-parse', 'HEAD~1');
    const result = await rollbackAndReturn(initialState(best), [], ['latest warning']);
    expect(git('rev-parse', 'HEAD')).toBe(best);
    expect(preview.restorePreviewAfterRollback).toHaveBeenCalledWith(expect.objectContaining({ projectDir: dir }));
    expect(result).toMatchObject({ restoredBestCandidate: true, rollbackPreview: { ok: true } });
  });

  it('reports a failed rebuild so the candidate is not delivered', async () => {
    preview.restorePreviewAfterRollback.mockResolvedValueOnce({ ok: false, error: 'vite build failed' });
    const best = git('rev-parse', 'HEAD~1');
    const result = await rollbackAndReturn(initialState(best), [], ['latest warning']);
    expect(result.rollbackPreview).toEqual({ ok: false, error: 'vite build failed' });
  });
});
