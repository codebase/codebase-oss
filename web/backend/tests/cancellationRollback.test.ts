import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error plain JS module
import { restoreUserCancelledProject } from '../agent/nativeStream/cancellationRollback.js';

describe('user cancellation rollback', () => {
  it('restores source before deterministically restoring the visible preview', async () => {
    const calls: string[] = [];
    const restoreSource = vi.fn(async () => {
      calls.push('source');
      return { restored: true, reason: 'restored', paths: ['src/App.tsx'] };
    });
    const restorePreview = vi.fn(async () => {
      calls.push('preview');
      return { ok: true };
    });

    const result = await restoreUserCancelledProject({
      abortCause: { code: 'user-cancelled' },
      projectDir: '/tmp/project',
      session: { scaffoldId: 'scaffold-react' },
      sendAll: vi.fn(),
      baseline: { enabled: true, head: 'abc' },
      restoreSource,
      restorePreview,
    });

    expect(calls).toEqual(['source', 'preview']);
    expect(result).toEqual({
      restored: true,
      reason: 'restored',
      paths: ['src/App.tsx'],
      previewRestored: true,
      preview: { ok: true, restarted: false },
    });
  });

  it('does not touch the preview when source rollback fails', async () => {
    const restorePreview = vi.fn();
    const result = await restoreUserCancelledProject({
      abortCause: { code: 'user-cancelled' },
      restoreSource: vi.fn(async () => ({
        restored: false,
        reason: 'verification-failed',
        paths: ['src/App.tsx'],
      })),
      restorePreview,
    });

    expect(restorePreview).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      restored: false,
      reason: 'verification-failed',
      previewRestored: false,
    });
  });

  it('reports a preview restore failure without undoing truthful source evidence', async () => {
    const result = await restoreUserCancelledProject({
      abortCause: { code: 'user-cancelled' },
      restoreSource: vi.fn(async () => ({
        restored: true,
        reason: 'restored',
        paths: ['src/App.tsx'],
      })),
      restorePreview: vi.fn(async () => { throw new Error('preview rebuild failed'); }),
    });

    expect(result).toMatchObject({
      restored: true,
      previewRestored: false,
      preview: { ok: false, error: 'preview rebuild failed' },
    });
  });

  it('does nothing for non-user abort causes', async () => {
    const restoreSource = vi.fn();
    expect(await restoreUserCancelledProject({
      abortCause: { code: 'build-timeout' },
      restoreSource,
    })).toBeNull();
    expect(restoreSource).not.toHaveBeenCalled();
  });
});
