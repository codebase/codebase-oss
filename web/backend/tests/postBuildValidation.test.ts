import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error - plain JS module
import { syncPreviewStateAfterValidation } from '../agent/nativeStream/postBuildValidation.js';

describe('post-build validation handoff', () => {
  it('clears a stale build error before the final gate after repair passes', async () => {
    const session: any = {
      lastBuildError: 'syntax error from the pre-repair tree',
      lastBuildFailure: { reason: 'build-error' },
      qaReady: false,
    };
    const finalGate = vi.fn(async ({ session: gateSession }) => {
      expect(gateSession.lastBuildError).toBeNull();
      return { ok: true, entry: 'index.html', baseDir: '' };
    });

    const result = await syncPreviewStateAfterValidation({
      session,
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      currentBuildId: 'build-1',
      validationResult: { valid: true, warnings: [] },
      setPreviewState: vi.fn(),
      log: { warn: vi.fn() },
      validateAndSyncPreviewStateFn: finalGate,
    });

    expect(result.ok).toBe(true);
    expect(session.qaReady).toBe(true);
    expect(session.lastBuildFailure).toBeNull();
    expect(finalGate).toHaveBeenCalledWith(expect.objectContaining({
      skipBrowserSmoke: true,
    }));
  });

  it('preserves the final QA reason for the status endpoint', async () => {
    const session: any = {};
    const finalGate = vi.fn(async () => ({
      ok: false,
      reason: 'browser-runtime-error',
      hint: 'Route crashed after load.',
    }));

    await syncPreviewStateAfterValidation({
      session,
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      currentBuildId: 'build-1',
      validationResult: { valid: true, warnings: [] },
      setPreviewState: vi.fn(),
      log: { warn: vi.fn() },
      validateAndSyncPreviewStateFn: finalGate,
    });

    expect(session.qaReady).toBe(false);
    expect(session.lastBuildFailure).toMatchObject({
      reason: 'browser-runtime-error',
      hint: 'Route crashed after load.',
    });
  });
});
