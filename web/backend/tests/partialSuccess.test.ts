import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  runValidationPhase: vi.fn(),
  syncPreviewStateAfterValidation: vi.fn(),
  debitBuildCredits: vi.fn().mockResolvedValue(undefined),
  evaluateBuildOutcome: vi.fn(),
}));

vi.mock('../agent/sessionManager.js', () => ({ persistSession: vi.fn() }));
vi.mock('../agent/build/creditDebiting.js', () => ({ debitBuildCredits: mocks.debitBuildCredits }));
vi.mock('../agent/nativeStream/postBuildLifecycle.js', () => ({
  completeProjectAndCommit: vi.fn().mockResolvedValue(undefined),
  runBundlerPhase: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../agent/nativeStream/postBuildValidation.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/nativeStream/postBuildValidation.js')>();
  return {
    ...actual,
    runValidationPhase: mocks.runValidationPhase,
    handleRollback: vi.fn().mockResolvedValue(false),
    syncPreviewStateAfterValidation: mocks.syncPreviewStateAfterValidation,
    verifyAssetManifest: vi.fn().mockResolvedValue(undefined),
  };
});
vi.mock('../agent/nativeStream/postBuildPreview.js', () => ({
  startPostBuildPreview: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../agent/nativeStream/postBuildPersistence.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/nativeStream/postBuildPersistence.js')>();
  return {
    ...actual,
    buildCompletionSummary: vi.fn().mockResolvedValue('Built your recipe box'),
    persistSuccessfulBuildArtifacts: vi.fn(),
    recordBuildLedger: vi.fn(),
    recordFollowUpHistory: vi.fn(),
  };
});
vi.mock('../agent/evaluateBuildOutcome.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/evaluateBuildOutcome.js')>();
  mocks.evaluateBuildOutcome.mockImplementation(actual.evaluateBuildOutcome);
  return { evaluateBuildOutcome: mocks.evaluateBuildOutcome };
});
vi.mock('../services/projectSecretsService.js', () => ({ listSecretNames: vi.fn().mockResolvedValue([]) }));
vi.mock('../agent/envVarScanner.js', () => ({
  scanEnvVarReferences: vi.fn().mockResolvedValue({
    used: new Set(), missing: [], reserved: new Set(), byFile: new Map(),
  }),
}));

import {
  classifyUnresolvedWarnings,
  partialSuccessHeadline,
  unresolvedDeliveryFailure,
} from '../agent/build/partialSuccess.js';
import { buildQualityNotes } from '../agent/build/qualityNotes.js';
import { evaluateBuildOutcome } from '../agent/evaluateBuildOutcome.js';
import { handleSuccessfulBuild } from '../agent/nativeStream/completionHandlers.js';
// @ts-expect-error — plain JS module
import { postDoneTailSettled } from '../agent/nativeStream/postDoneTail.js';
import { handleRollback } from '../agent/nativeStream/postBuildValidation.js';
// @ts-expect-error - plain JS module
import { findingSignatures, qualityBaselineFrom } from '../agent/repair/qualityBaseline.js';

const INTERACTION = 'Browser preview check failed: browser-interaction-error — "Save recipe" button did nothing';
const OVERFLOW = 'Browser preview check failed: browser-layout-quality-error — mobile horizontal overflow at 390px';
const RUNTIME = "Browser preview check failed: browser-runtime-error — Store subscriber failed ReferenceError: Cannot access 'openCreator' before initialization";
const RUNTIME_BLANK = `${RUNTIME}\nblank content area at http://x/preview/p/: the page renders navigation chrome but no main content — the app root likely failed to mount`;

beforeEach(() => {
  mocks.runValidationPhase.mockReset();
  mocks.syncPreviewStateAfterValidation.mockReset();
  mocks.debitBuildCredits.mockClear();
  mocks.evaluateBuildOutcome.mockClear();
});

describe('classifyUnresolvedWarnings', () => {
  it('treats browser quality findings on a rendering page as partial success', () => {
    const out = classifyUnresolvedWarnings([INTERACTION, OVERFLOW]);
    expect(out.partial).toBe(true);
    expect(out.notes.map((n) => n.code)).toEqual(['browser-interaction-error', 'browser-viewport-overflow']);
    expect(out.notes[0].evidence).toBe('"Save recipe" button did nothing');
  });

  it('delivers a rendering page that still throws as a high-confidence failure note', () => {
    // Session 9f12533a: repair could not fix the store subscriber; the app
    // rendered and was shown as done/ok with a low-confidence console note.
    const out = classifyUnresolvedWarnings([RUNTIME]);
    expect(out.partial).toBe(true);
    expect(out.notes).toEqual([{ code: 'browser-runtime-error', evidence: expect.stringContaining('openCreator') }]);
    expect(partialSuccessHeadline(out.notes)).toMatch(/throws an error/i);
    expect(partialSuccessHeadline(classifyUnresolvedWarnings([INTERACTION]).notes)).toBe('Your app is ready, with a few things still to fix');
    expect(unresolvedDeliveryFailure(out.notes, 5)).toEqual({
      reason: 'runtime-error-unresolved',
      hint: expect.stringContaining('openCreator'),
      at: 5,
    });
    expect(unresolvedDeliveryFailure(classifyUnresolvedWarnings([INTERACTION]).notes)).toBeNull();
  });

  it('keeps crashes, broken builds, and missing scripts as hard failures', () => {
    expect(classifyUnresolvedWarnings([INTERACTION, RUNTIME_BLANK]).partial).toBe(false);
    expect(classifyUnresolvedWarnings(['npm run build failed: Type error']).partial).toBe(false);
    expect(classifyUnresolvedWarnings(['Browser preview check failed: browser-resource-error — 404 script http://x/app.js']).partial).toBe(false);
    expect(classifyUnresolvedWarnings(['Browser preview check failed: browser-resource-error — 404 image http://x/hero.webp']).partial).toBe(true);
    expect(classifyUnresolvedWarnings([]).partial).toBe(false);
  });
});

describe('billing for a partial success', () => {
  it('stays uncharged, as when these builds were reported failed', () => {
    expect(evaluateBuildOutcome({ buildSuccess: true, qaReady: true, partial: true, fileCount: 4, doneReason: 'complete' }))
      .toEqual({ outcome: 'success_with_notes', consumeTurn: false, chargeMetered: false });
    expect(evaluateBuildOutcome({ buildSuccess: true, qaReady: false, partial: true, fileCount: 4 }).outcome).toBe('qa_failed');
    expect(evaluateBuildOutcome({ error: new Error('x'), partial: true }).outcome).toBe('failed');
  });
});

describe('quality notes for unresolved checks', () => {
  it('produce product-language notes with the partial headline', () => {
    const notes = buildQualityNotes(classifyUnresolvedWarnings([INTERACTION, OVERFLOW]).notes, { headline: 'Ready with notes' });
    expect(notes?.headline).toBe('Ready with notes');
    expect(notes?.primary.map((n) => n.title)).toEqual([
      'Some buttons or forms may not respond yet',
      'Parts of the layout overflow on phones or tablets',
    ]);
  });
});

function args(overrides: Record<string, unknown> = {}) {
  const session: any = {
    sessionId: 's1',
    projectId: 'p1',
    projectDir: '/tmp/p1',
    buildLedger: [],
    followUpHistory: [],
  };
  return {
    doneEvent: { reason: 'complete' },
    session,
    projectId: 'p1',
    projectDir: '/tmp/p1',
    currentBuildId: 'b1',
    fileCount: 5,
    buildModel: 'd4f',
    isFollowUp: false,
    sendAll: vi.fn(),
    creditSystemActive: true,
    allTools: [],
    setPreviewState: vi.fn().mockResolvedValue(undefined),
    log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    ...overrides,
  };
}

function servingCheck() {
  mocks.syncPreviewStateAfterValidation.mockImplementation(async ({ session, validationResult }: any) => {
    session.qaReady = validationResult.valid;
    return validationResult.valid ? { ok: true, entry: 'index.html' } : { ok: false, reason: 'qa-failed' };
  });
}

describe('handleSuccessfulBuild with unresolved quality checks', () => {
  it('delivers a first build that renders as success with notes and a summary', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false,
      files: [{ path: 'src/App.tsx' }],
      warnings: [INTERACTION],
      rolledBack: false,
      restoredBestCandidate: true,
      repairAttempts: 2,
    });
    servingCheck();
    const a = args();
    await handleSuccessfulBuild(a as any);

    expect(mocks.syncPreviewStateAfterValidation.mock.calls[0][0].validationResult.valid).toBe(true);
    const completion = a.sendAll.mock.calls.find(([t]: [string]) => t === 'completion')?.[1];
    // done ships the generic line; the summarizer's sentence follows after it.
    expect(completion).toMatchObject({ status: 'success-with-notes', summary: 'Project built successfully with 1 file(s)' });
    await postDoneTailSettled(a.session);
    expect(a.sendAll).toHaveBeenCalledWith('completion-summary', expect.objectContaining({ summary: 'Built your recipe box' }));
    expect(completion.notes).toEqual([{ code: 'browser-interaction-error', evidence: '"Save recipe" button did nothing' }]);
    expect(a.sendAll).toHaveBeenCalledWith('quality-notes', expect.objectContaining({
      headline: 'Your app is ready, with a few things still to fix',
    }));
    expect(a.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({
      previewState: expect.objectContaining({ status: 'ready' }),
    }));
    expect(mocks.evaluateBuildOutcome).toHaveBeenCalledWith(expect.objectContaining({ partial: true }));
    expect(mocks.debitBuildCredits.mock.calls[0][5]).toMatchObject({ outcome: 'success_with_notes', consumeTurn: false });
  });

  it('delivers an app that renders but still throws as a failure note, never as clean', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false,
      files: [{ path: 'src/App.tsx' }],
      warnings: [RUNTIME],
      rolledBack: false,
      restoredBestCandidate: true,
      repairAttempts: 2,
    });
    servingCheck();
    const a = args();
    await handleSuccessfulBuild(a as any);

    const completion = a.sendAll.mock.calls.find(([t]: [string]) => t === 'completion')?.[1];
    expect(completion.status).toBe('incomplete');
    expect(completion.notes).toEqual([{ code: 'browser-runtime-error', evidence: expect.stringContaining('openCreator') }]);
    expect(a.sendAll).toHaveBeenCalledWith('quality-notes', expect.objectContaining({
      headline: expect.stringMatching(/throws an error/i),
      primary: [expect.objectContaining({ code: 'browser-runtime-error', confidence: 'high' })],
    }));
    expect(a.sendAll).toHaveBeenCalledWith('quality-pass', expect.objectContaining({ phase: 'finished', result: 'notes' }));
    expect(a.session.lastBuildFailure).toMatchObject({ reason: 'runtime-error-unresolved', hint: expect.stringContaining('openCreator') });
    expect(mocks.debitBuildCredits.mock.calls[0][5]).toMatchObject({ outcome: 'success_with_notes', consumeTurn: false });
  });

  it('still fails a first build whose page crashes', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false,
      files: [{ path: 'src/App.tsx' }],
      warnings: [RUNTIME_BLANK],
      rolledBack: false,
      repairAttempts: 2,
    });
    servingCheck();
    const a = args();
    await handleSuccessfulBuild(a as any);

    expect(a.sendAll).not.toHaveBeenCalledWith('completion', expect.anything());
    expect(a.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({ qaFailed: true }));
    expect(mocks.debitBuildCredits.mock.calls[0][5]).toMatchObject({ outcome: 'qa_failed' });
  });

  it('still fails a partial build whose preview does not serve', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false,
      files: [{ path: 'src/App.tsx' }],
      warnings: [INTERACTION],
      rolledBack: false,
      repairAttempts: 2,
    });
    mocks.syncPreviewStateAfterValidation.mockImplementation(async ({ session }: any) => {
      session.qaReady = false;
      return { ok: false, reason: 'no-entry' };
    });
    const a = args();
    await handleSuccessfulBuild(a as any);

    expect(a.sendAll).not.toHaveBeenCalledWith('completion', expect.anything());
    expect(a.sendAll).not.toHaveBeenCalledWith('quality-notes', expect.anything());
  });
});

describe('quality baseline across builds', () => {
  const FOLLOW_UP_OVERFLOW = 'Browser preview check failed: browser-layout-quality-error — mobile horizontal overflow at 412px';

  it('records a delivered first build’s unresolved findings as the baseline', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false, files: [{ path: 'src/App.tsx' }], warnings: [OVERFLOW], rolledBack: false, repairAttempts: 2,
    });
    servingCheck();
    const a = args();
    await handleSuccessfulBuild(a as any);

    expect(a.session.qualityBaseline).toMatchObject({
      version: 1,
      signatures: findingSignatures(OVERFLOW),
    });
    expect(findingSignatures(FOLLOW_UP_OVERFLOW)).toEqual(a.session.qualityBaseline.signatures);
  });

  it('records no baseline for a first build that failed', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false, files: [{ path: 'src/App.tsx' }], warnings: [RUNTIME_BLANK], rolledBack: false, repairAttempts: 2,
    });
    servingCheck();
    const a = args();
    await handleSuccessfulBuild(a as any);

    expect(a.session.qualityBaseline.signatures).toEqual([]);
  });

  it('completes, bills, and carries the baseline for a follow-up that only inherited findings', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: true,
      files: [{ path: 'src/App.tsx' }],
      warnings: [FOLLOW_UP_OVERFLOW],
      qualityWarnings: [{ code: 'browser-viewport-overflow', evidence: 'mobile horizontal overflow at 412px' }],
      preExistingWarnings: [FOLLOW_UP_OVERFLOW],
      rolledBack: false,
      repairAttempts: 0,
    });
    servingCheck();
    const a = args({ isFollowUp: true });
    a.session.qualityBaseline = qualityBaselineFrom([OVERFLOW], 1);
    await handleSuccessfulBuild(a as any);

    const completion = a.sendAll.mock.calls.find(([t]: [string]) => t === 'completion')?.[1];
    expect(completion).toMatchObject({ summary: expect.stringMatching(/^Updated \d+ file/) });
    await postDoneTailSettled(a.session);
    expect(a.sendAll).toHaveBeenCalledWith('completion-summary', expect.objectContaining({ summary: 'Built your recipe box' }));
    expect(completion.status).not.toBe('success-with-notes');
    expect(a.session.qaReady).toBe(true);
    expect(mocks.debitBuildCredits.mock.calls[0][5]).toMatchObject({ outcome: 'success', consumeTurn: true, chargeMetered: true });
    expect(a.session.qualityBaseline.signatures).toEqual(findingSignatures(OVERFLOW));
  });

  it('clears the baseline once a follow-up passes cleanly', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: true, files: [{ path: 'src/App.tsx' }], warnings: [], rolledBack: false, repairAttempts: 0,
    });
    servingCheck();
    const a = args({ isFollowUp: true });
    a.session.qualityBaseline = qualityBaselineFrom([OVERFLOW], 1);
    await handleSuccessfulBuild(a as any);

    expect(a.session.qualityBaseline.signatures).toEqual([]);
  });

  it('keeps the baseline when a follow-up is rolled back to the previous tree', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false, files: [{ path: 'src/App.tsx' }], warnings: [RUNTIME], rolledBack: true, repairAttempts: 2,
    });
    (handleRollback as any).mockResolvedValueOnce(true);
    const a = args({ isFollowUp: true });
    const baseline = qualityBaselineFrom([OVERFLOW], 1);
    a.session.qualityBaseline = baseline;
    await handleSuccessfulBuild(a as any);

    expect(a.session.qualityBaseline).toBe(baseline);
  });
});
