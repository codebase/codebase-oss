import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  debitBuildCredits: vi.fn().mockResolvedValue(undefined),
  validateAndSyncPreviewState: vi.fn().mockResolvedValue({ ok: true }),
  validateAndRepair: vi.fn(),
}));

vi.mock('../agent/build/creditDebiting.js', () => ({
  debitBuildCredits: mocks.debitBuildCredits,
}));

vi.mock('../agent/nativeStream/previewStateSync.js', () => ({
  validateAndSyncPreviewState: mocks.validateAndSyncPreviewState,
}));

// handleRollback does not use these, but they are module-level imports.
vi.mock('../agent/buildRepairLoop.js', () => ({ validateAndRepair: mocks.validateAndRepair }));
vi.mock('../agent/build/buildManifest.js', () => ({ writeBuildManifest: vi.fn() }));

import {
  handleRollback,
  runValidationPhase,
} from '../agent/nativeStream/postBuildValidation.js';
import { createBuildTimeline } from '../agent/buildTimeline.js';

beforeEach(() => {
  vi.clearAllMocks();
});

function baseArgs(overrides: Record<string, unknown> = {}): any {
  return {
    validationResult: {
      rolledBack: true,
      files: [{ path: 'app/page.tsx' }],
      warnings: ['npm run build failed'],
      repairAttempts: 3,
      qaFailedCandidates: [],
    },
    session: { sessionId: 'session-1', projectDir: '/tmp/project-1' },
    projectId: 'project-1',
    projectDir: '/tmp/project-1',
    currentBuildId: 'build-2',
    buildModel: 'd4f',
    isFollowUp: true,
    sendAll: vi.fn(),
    setPreviewState: vi.fn().mockResolvedValue(undefined),
    creditSystemActive: true,
    log: { info: vi.fn(), warn: vi.fn() },
    ...overrides,
  };
}

describe('handleRollback (bd code-pta8)', () => {
  it('reports the preserved attempt instead of telling the user to rephrase', async () => {
    const preservedAttempt = {
      ref: 'attempt/1790000000000',
      commit: 'c1',
      baseCommit: 'b1',
      files: [{ status: 'M', path: 'app/page.tsx' }],
      fileCount: 1,
      summary: '1 file changed; validation stopped on: npm run build failed',
    };
    const args = baseArgs();
    args.validationResult.preservedAttempt = preservedAttempt;

    await handleRollback(args);

    const completion = args.sendAll.mock.calls.find(([type]: [string]) => type === 'completion')[1];
    expect(completion.preservedAttempt).toEqual(preservedAttempt);
    expect(completion.summary).toContain('Your changes are not lost');
    expect(completion.summary).not.toContain('Try rephrasing');
  });

  it('records the turn as failed so the project cannot settle as completed', async () => {
    const args = baseArgs();

    const handled = await handleRollback(args);

    expect(handled).toBe(true);
    // nativeStreamProcessor derives terminalStatus from lastBuildFailure; without
    // it a rolled-back build settles as 'completed' and the user is told it worked.
    expect(args.session.lastBuildFailure).toMatchObject({ reason: 'rolled-back' });
    expect(args.session.lastBuildFailure.hint).toContain('previous working version');
  });

  it('tells the client the turn failed instead of emitting a bare done', async () => {
    const args = baseArgs();

    await handleRollback(args);

    expect(args.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({
      projectId: 'project-1',
      qaFailed: true,
      reason: 'rolled-back',
      previewState: { status: 'ready', retainedLastGood: true },
    }));
  });

  it('re-derives preview state from the restored tree', async () => {
    const args = baseArgs();

    await handleRollback(args);

    // The bundler phase wrote previewState from the failed candidate tree; leaving
    // it there is what left a stale 'ready' pointing at a build no longer on disk.
    expect(mocks.validateAndSyncPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      currentBuildId: 'build-2',
      setPreviewState: args.setPreviewState,
    }));
    const validationOrder = mocks.validateAndSyncPreviewState.mock.invocationCallOrder[0];
    const progressOrder = args.sendAll.mock.invocationCallOrder.find(
      (_order: number, index: number) => args.sendAll.mock.calls[index][0] === 'progress',
    );
    expect(validationOrder).toBeLessThan(progressOrder);
  });

  it('clears the discarded candidate build error before revalidating', async () => {
    const args = baseArgs({
      session: {
        sessionId: 'session-1',
        projectDir: '/tmp/project-1',
        lastBuildError: 'npm run build failed in the candidate',
      },
    });

    await handleRollback(args);

    // Left set, validateAndSyncPreviewState turns it into buildExitCode: 1 and
    // marks the restored tree failed on project types that skip the post-rollback
    // static rebuild (nextjs), contradicting the retained-last-good report.
    expect(args.session.lastBuildError).toBeNull();
  });

  it('reports failed when the restored tree does not validate', async () => {
    mocks.validateAndSyncPreviewState.mockResolvedValueOnce({
      ok: false,
      reason: 'entry-missing',
      hint: 'index.html not found',
    });
    const args = baseArgs();

    await handleRollback(args);

    expect(args.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({
      qaFailed: true,
      previewState: expect.objectContaining({ status: 'failed', reason: 'entry-missing' }),
    }));
    expect(args.sendAll).toHaveBeenCalledWith('progress', expect.objectContaining({
      message: 'Rolled back to previous version',
    }));
    expect(args.session.lastBuildFailure.hint).not.toContain('previous working version');
  });

  it('does not claim a working version when the controlled Next restart failed', async () => {
    const args = baseArgs({
      validationResult: {
        rolledBack: true,
        files: [{ path: 'app/page.tsx' }],
        warnings: ['browser smoke failed'],
        repairAttempts: 2,
        qaFailedCandidates: [],
        rollbackPreview: { ok: false, restarted: false, error: 'next failed to start' },
      },
    });

    await handleRollback(args);

    expect(args.sendAll).toHaveBeenCalledWith('progress', expect.objectContaining({
      message: 'Rolled back to previous version',
    }));
    expect(args.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
    expect(args.session.lastBuildFailure.hint).toContain('previous version was restored');
    expect(args.session.lastBuildFailure.hint).not.toContain('previous working version');
  });

  it('survives a preview resync failure without failing the rollback', async () => {
    mocks.validateAndSyncPreviewState.mockRejectedValueOnce(new Error('convex down'));
    const args = baseArgs();

    await expect(handleRollback(args)).resolves.toBe(true);
    expect(args.log.warn).toHaveBeenCalledWith(
      'post-rollback previewState resync failed',
      expect.objectContaining({ projectId: 'project-1' }),
    );
  });

  it('does nothing when the build was not rolled back', async () => {
    const args = baseArgs({
      validationResult: { rolledBack: false, files: [], warnings: [], repairAttempts: 0 },
    });

    expect(await handleRollback(args)).toBe(false);
    expect(args.sendAll).not.toHaveBeenCalled();
    expect(args.session.lastBuildFailure).toBeUndefined();
    expect(mocks.validateAndSyncPreviewState).not.toHaveBeenCalled();
  });
});

describe('runValidationPhase receipts', () => {
  it('reports findings a follow-up inherited as notes under their own headline', async () => {
    const evidence = 'mobile horizontal overflow at http://127.0.0.1:3001/preview/p/: document scrollWidth is 476px in a 375px viewport';
    mocks.validateAndRepair.mockResolvedValueOnce({
      valid: true,
      files: [{ path: 'src/App.tsx' }],
      warnings: [`Browser preview check failed: browser-layout-quality-error — ${evidence}`],
      qualityWarnings: [{ code: 'browser-viewport-overflow', evidence }],
      preExistingWarnings: [`Browser preview check failed: browser-layout-quality-error — ${evidence}`],
      rolledBack: false,
      repairAttempts: 0,
    });
    const session: any = { buildTimeline: createBuildTimeline({ now: () => 1 }) };
    const sendAll = vi.fn();

    await runValidationPhase({ session, sendAll, isFollowUp: true, allTools: [] });

    expect(session.qualityNotes).toMatchObject({
      headline: 'Your change is ready. Some earlier issues are still open',
      primary: [expect.objectContaining({ code: 'browser-viewport-overflow', evidence })],
    });
    expect(sendAll).toHaveBeenCalledWith('quality-notes', session.qualityNotes);
  });

  it('retains repair attempts for the durable build receipt', async () => {
    mocks.validateAndRepair.mockResolvedValueOnce({
      valid: true,
      files: [{ path: 'src/App.tsx' }],
      warnings: [],
      rolledBack: false,
      repairAttempts: 2,
      qaDurationMs: 120,
      repairDurationMs: 340,
    });
    const session = { buildTimeline: createBuildTimeline({ now: () => 1 }) };

    await runValidationPhase({
      session,
      sendAll: vi.fn(),
      isFollowUp: false,
      allTools: [],
    });

    expect(session._repairAttempts).toBe(2);
    expect(session.buildTimeline.snapshot()).toEqual(expect.arrayContaining([
      expect.objectContaining({ phase: 'qa', durationMs: 120 }),
      expect.objectContaining({ phase: 'repair', durationMs: 340, attempts: 2 }),
    ]));
  });

  it('forwards final-preview evidence and aggregates earlier repair attempts', async () => {
    mocks.validateAndRepair.mockResolvedValueOnce({
      valid: true,
      files: [{ path: 'app/page.tsx' }],
      warnings: [],
      rolledBack: false,
      repairAttempts: 1,
      qaDurationMs: 40,
      repairDurationMs: 80,
    });
    const session: any = { buildTimeline: createBuildTimeline({ now: () => 1 }) };
    const initialWarnings = [
      "Browser preview check failed: browser-runtime-error — Hydration failed because the server rendered text didn't match the client.",
    ];

    const result = await runValidationPhase({
      session,
      sendAll: vi.fn(),
      isFollowUp: false,
      allTools: [],
      initialWarnings,
      priorRepairAttempts: 2,
    });

    expect(mocks.validateAndRepair).toHaveBeenCalledWith(
      session,
      expect.any(Function),
      false,
      [],
      { initialWarnings },
    );
    expect(result.repairAttempts).toBe(3);
    expect(session._repairAttempts).toBe(3);
  });
});
