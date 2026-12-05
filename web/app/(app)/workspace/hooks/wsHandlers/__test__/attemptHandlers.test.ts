import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notifications } from '@mantine/notifications';
import { createMockContext } from './mockContext';
import {
  handleAttemptDiff,
  handleAttemptPreserved,
  handleAttemptRestored,
  parsePreservedAttempt,
} from '../attemptHandlers';
import { handleError } from '../metadataHandlers';
import { handleCompleteOrDone, handleCompletion, resetCompletionDedup } from '../buildHandlers';

vi.mock('@mantine/notifications', () => ({ notifications: { show: vi.fn() } }));
vi.mock('@/lib/backendAuth', () => ({ authedBackendFetch: vi.fn(async () => ({ ok: false })) }));

const preserved = {
  projectId: 'p1',
  ref: 'attempt/1700000000000',
  commit: 'abc123',
  baseCommit: 'def456',
  files: [{ status: 'M', path: 'src/App.tsx' }, { status: 'A', path: 'src/Streak.tsx' }],
  fileCount: 2,
  summary: '2 files changed',
};

beforeEach(() => {
  vi.mocked(notifications.show).mockClear();
  resetCompletionDedup();
});

describe('attempt-preserved', () => {
  it('stores the attempt the backend kept after a rollback', () => {
    const ctx = createMockContext();
    handleAttemptPreserved(preserved, ctx);
    expect(ctx.setPreservedAttempt).toHaveBeenCalledWith({
      ref: 'attempt/1700000000000',
      commit: 'abc123',
      baseCommit: 'def456',
      files: preserved.files,
      fileCount: 2,
      summary: '2 files changed',
    });
  });

  it('ignores a payload without a ref', () => {
    expect(parsePreservedAttempt({ files: [] })).toBeNull();
    const ctx = createMockContext();
    handleAttemptPreserved({ summary: 'x' }, ctx);
    expect(ctx.setPreservedAttempt).not.toHaveBeenCalled();
  });

  it('is also read from a rolled-back completion', () => {
    const ctx = createMockContext();
    handleCompletion({ projectId: 'p1', summary: 'rolled back', rolledBack: true, preservedAttempt: preserved }, ctx);
    expect(ctx.setPreservedAttempt).toHaveBeenCalledWith(expect.objectContaining({ ref: preserved.ref }));
  });
});

describe('attempt-diff', () => {
  it('stores the patch and clears the pending request', () => {
    const ctx = createMockContext({ attemptActionRef: { current: 'diff' } });
    handleAttemptDiff({ ref: preserved.ref, patch: 'diff --git a/x b/x', truncated: true, files: preserved.files }, ctx);
    expect(ctx.attemptActionRef.current).toBeNull();
    expect(ctx.setAttemptDiff).toHaveBeenCalledWith({
      ref: preserved.ref, patch: 'diff --git a/x b/x', truncated: true, files: preserved.files,
    });
  });
});

describe('attempt-restored', () => {
  it('leaves the rolled-back state and reloads the preview and history', () => {
    const ctx = createMockContext({ attemptActionRef: { current: 'restore' } });
    handleAttemptRestored({ projectId: 'p1', ref: preserved.ref, commit: 'abc123', files: preserved.files, previewOk: true }, ctx);
    expect(ctx.attemptActionRef.current).toBeNull();
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('success');
    expect(ctx.setStopCause).toHaveBeenCalledWith(null);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalled();
    expect(ctx.refreshCommits).toHaveBeenCalled();
    const clear = vi.mocked(ctx.setPreservedAttempt).mock.calls[0]![0] as (prev: unknown) => unknown;
    expect(clear({ ref: preserved.ref })).toBeNull();
    expect(clear({ ref: 'attempt/other' })).toEqual({ ref: 'attempt/other' });
  });

  it('warns when the preview did not come back cleanly', () => {
    const ctx = createMockContext();
    handleAttemptRestored({ projectId: 'p1', ref: preserved.ref, previewOk: false }, ctx);
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ color: 'yellow' }));
  });
});

describe('attempt refusals', () => {
  it('shows a refused restore as a notice, not a failed build', () => {
    const ctx = createMockContext({ attemptActionRef: { current: 'restore' } });
    handleError({ message: 'Wait for the current build to finish before restoring an attempt.' }, ctx);
    expect(ctx.setBuildOutcome).not.toHaveBeenCalled();
    expect(ctx.attemptActionRef.current).toBeNull();
    expect(notifications.show).toHaveBeenCalledWith(expect.objectContaining({ title: 'Could not keep that change' }));
  });

  it('still fails the build for an error when no attempt request is pending', () => {
    const ctx = createMockContext();
    handleError({ message: 'Something broke' }, ctx);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('failed');
  });
});

describe('success-with-notes', () => {
  it('is a success: the app shows, never the failure panel', () => {
    const ctx = createMockContext();
    handleCompletion({ projectId: 'p1', summary: 'Built it', status: 'success-with-notes', notes: [{ code: 'viewport-overflow', evidence: 'x' }] }, ctx);
    handleCompleteOrDone({ projectId: 'p1', previewState: { status: 'ready' } }, ctx);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(true);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('success');
    expect(ctx.setBuildOutcome).not.toHaveBeenCalledWith('failed');
    expect(ctx.setBuildOutcome).not.toHaveBeenCalledWith('qa-failed');
  });
});
