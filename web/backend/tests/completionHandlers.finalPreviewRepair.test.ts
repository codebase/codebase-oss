import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  completeProjectAndCommit: vi.fn().mockResolvedValue(undefined),
  runBuildImagesPhase: vi.fn().mockResolvedValue(null),
  runDeferredImagePass: vi.fn().mockResolvedValue(null),
  standInRequests: [] as Array<Record<string, unknown>>,
  buildCompletionSummary: vi.fn().mockResolvedValue('Built it'),
  persistSuccessfulBuildArtifacts: vi.fn(),
  runBundlerPhase: vi.fn().mockResolvedValue(undefined),
  runValidationPhase: vi.fn(),
  handleRollback: vi.fn().mockResolvedValue(false),
  syncPreviewStateAfterValidation: vi.fn(),
  verifyAssetManifest: vi.fn().mockResolvedValue(undefined),
  startPostBuildPreview: vi.fn().mockResolvedValue(undefined),
  debitBuildCredits: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../agent/sessionManager.js', () => ({ persistSession: vi.fn() }));
vi.mock('../agent/build/creditDebiting.js', () => ({ debitBuildCredits: mocks.debitBuildCredits }));
vi.mock('../agent/nativeStream/postBuildLifecycle.js', () => ({
  completeProjectAndCommit: mocks.completeProjectAndCommit,
  runBundlerPhase: mocks.runBundlerPhase,
}));
vi.mock('../agent/nativeStream/postBuildValidation.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/nativeStream/postBuildValidation.js')>();
  return {
    ...actual,
    runValidationPhase: mocks.runValidationPhase,
    handleRollback: mocks.handleRollback,
    syncPreviewStateAfterValidation: mocks.syncPreviewStateAfterValidation,
    verifyAssetManifest: mocks.verifyAssetManifest,
  };
});
vi.mock('../agent/nativeStream/buildImagesPhase.js', () => ({
  runBuildImagesPhase: mocks.runBuildImagesPhase,
  runDeferredImagePass: mocks.runDeferredImagePass,
  createStandInImageGenerator: vi.fn(() => ({ requests: mocks.standInRequests, generate: vi.fn() })),
}));
vi.mock('../agent/nativeStream/postBuildPreview.js', () => ({
  startPostBuildPreview: mocks.startPostBuildPreview,
}));
vi.mock('../agent/nativeStream/postBuildPersistence.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../agent/nativeStream/postBuildPersistence.js')>();
  return {
    ...actual,
    buildCompletionSummary: mocks.buildCompletionSummary,
    persistSuccessfulBuildArtifacts: mocks.persistSuccessfulBuildArtifacts,
    recordBuildLedger: vi.fn(),
    recordFollowUpHistory: vi.fn(),
  };
});
vi.mock('../agent/build/outcomeMetrics.js', () => ({
  computeConfidence: vi.fn().mockReturnValue(1),
  computeModelAttribution: vi.fn().mockReturnValue({}),
}));
const evaluateBuildOutcomeMock = vi.hoisted(() => vi.fn().mockReturnValue({ outcome: 'success', consumeTurn: true }));
vi.mock('../agent/evaluateBuildOutcome.js', () => ({
  evaluateBuildOutcome: evaluateBuildOutcomeMock,
}));
vi.mock('../services/projectSecretsService.js', () => ({ listSecretNames: vi.fn().mockResolvedValue([]) }));
vi.mock('../agent/envVarScanner.js', () => ({
  scanEnvVarReferences: vi.fn().mockResolvedValue({
    used: new Set(), missing: [], reserved: new Set(), byFile: new Map(),
  }),
}));

import { handleSuccessfulBuild } from '../agent/nativeStream/completionHandlers.js';
// @ts-expect-error — plain JS module
import { postDoneTailSettled } from '../agent/nativeStream/postDoneTail.js';
// @ts-expect-error — plain JS module
import { scheduleAdvisoryReview, takeAdvisoryReview } from '../agent/nativeStream/advisoryReview.js';

beforeEach(() => {
  vi.clearAllMocks();
  evaluateBuildOutcomeMock.mockReturnValue({ outcome: 'success', consumeTurn: true });
  mocks.buildCompletionSummary.mockResolvedValue('Built it');
  mocks.standInRequests.length = 0;
});

function baseArgs(overrides: Record<string, unknown> = {}) {
  return {
    doneEvent: { reason: 'complete' },
    session: {
      sessionId: 'session-1',
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      qaReady: true,
      buildLedger: [],
      followUpHistory: [],
    },
    projectId: 'project-1',
    projectDir: '/tmp/project-1',
    currentBuildId: 'build-1',
    fileCount: 1,
    buildModel: 'deepseek-v4-pro',
    isFollowUp: false,
    sendAll: vi.fn(),
    creditSystemActive: true,
    allTools: [],
    setPreviewState: vi.fn().mockResolvedValue(undefined),
    log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    ...overrides,
  };
}

const passingValidation = {
  valid: true, files: [{ path: 'src/App.tsx' }], warnings: [], rolledBack: false, repairAttempts: 0,
};

describe('single authoritative preview gate', () => {
  it('does not run a second repair ladder after successful GUI validation', async () => {
    const validation = {
      valid: true,
      files: [{ path: 'app/page.tsx' }],
      warnings: [],
      rolledBack: false,
      repairAttempts: 0,
    };
    mocks.runValidationPhase.mockResolvedValue(validation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({
      ok: true,
      entry: 'index.html',
      baseDir: '',
    });

    const sendAll = vi.fn();
    const session = {
      sessionId: 'session-1',
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      qaReady: true,
      buildLedger: [],
      followUpHistory: [],
    };
    await handleSuccessfulBuild({
      doneEvent: { reason: 'complete' },
      session,
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      currentBuildId: 'build-1',
      fileCount: 1,
      buildModel: 'deepseek-v4-pro',
      isFollowUp: false,
      sendAll,
      creditSystemActive: true,
      allTools: [],
      setPreviewState: vi.fn().mockResolvedValue(undefined),
      log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    });

    expect(mocks.runValidationPhase).toHaveBeenCalledTimes(1);
    expect(mocks.handleRollback).toHaveBeenCalledTimes(1);
    expect(mocks.syncPreviewStateAfterValidation).toHaveBeenCalledTimes(1);
    expect(sendAll).not.toHaveBeenCalledWith('progress', expect.objectContaining({
      data: 'final-preview-repair',
    }));
    expect(sendAll).toHaveBeenCalledWith('completion', expect.any(Object));
  });

  it('sends the validated proxy preview shape in the terminal WebSocket event', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: true,
      files: [{ path: 'app/page.tsx' }],
      warnings: [],
      rolledBack: false,
      repairAttempts: 0,
    });
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({
      ok: true,
      entry: '',
      baseDir: '',
      proxyMode: true,
      proxyPort: 4173,
    });

    const sendAll = vi.fn();
    await handleSuccessfulBuild({
      doneEvent: { reason: 'complete' },
      session: {
        sessionId: 'session-next',
        projectId: 'project-next',
        projectDir: '/tmp/project-next',
        projectType: 'nextjs',
        qaReady: true,
        buildLedger: [],
        followUpHistory: [],
      },
      projectId: 'project-next',
      projectDir: '/tmp/project-next',
      currentBuildId: 'build-next',
      fileCount: 1,
      buildModel: 'deepseek-v4-pro',
      isFollowUp: false,
      sendAll,
      creditSystemActive: true,
      allTools: [],
      setPreviewState: vi.fn().mockResolvedValue(undefined),
      log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    });

    expect(sendAll).toHaveBeenCalledWith('done', {
      projectId: 'project-next',
      buildOutcome: 'success',
      previewState: {
        status: 'ready',
        proxyMode: true,
        entry: '',
        proxyPort: 4173,
      },
    });
  });
});

describe('build image pass', () => {
  it('runs before the commit, bundle and validation so dist/ and QA see the images', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: true, files: [{ path: 'src/App.tsx' }], warnings: [], rolledBack: false, repairAttempts: 0,
    });
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    const session = {
      sessionId: 's', projectId: 'p', projectDir: '/tmp/p', scaffoldId: 'scaffold-react',
      qaReady: true, buildLedger: [], followUpHistory: [],
    };
    await handleSuccessfulBuild({
      doneEvent: { reason: 'complete' },
      session,
      projectId: 'p',
      projectDir: '/tmp/p',
      currentBuildId: 'b',
      fileCount: 1,
      buildModel: 'glm-5.2',
      isFollowUp: true,
      sendAll: vi.fn(),
      creditSystemActive: false,
      allTools: [],
      setPreviewState: vi.fn().mockResolvedValue(undefined),
      log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    });

    expect(mocks.runBuildImagesPhase).toHaveBeenCalledWith(expect.objectContaining({ session, projectId: 'p', projectDir: '/tmp/p', isFollowUp: true }));
    const imagesAt = mocks.runBuildImagesPhase.mock.invocationCallOrder[0];
    expect(imagesAt).toBeLessThan(mocks.completeProjectAndCommit.mock.invocationCallOrder[0]);
    expect(imagesAt).toBeLessThan(mocks.runBundlerPhase.mock.invocationCallOrder[0]);
    expect(imagesAt).toBeLessThan(mocks.runValidationPhase.mock.invocationCallOrder[0]);
  });
});

describe('restored best candidate', () => {
  it('is not delivered when its preview output could not be rebuilt', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false,
      files: [{ path: 'src/App.tsx' }],
      // A soft finding alone would normally ship the build with notes.
      warnings: ['Browser preview check failed: browser-interaction-error — button did nothing'],
      rolledBack: false,
      restoredBestCandidate: true,
      rollbackPreview: { ok: false, error: 'vite build failed' },
      repairAttempts: 2,
    });
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: false, reason: 'qa-failed' });

    await handleSuccessfulBuild({
      doneEvent: { reason: 'complete' },
      session: {
        sessionId: 'session-best',
        projectId: 'project-best',
        projectDir: '/tmp/project-best',
        qaReady: true,
        buildLedger: [],
        followUpHistory: [],
      },
      projectId: 'project-best',
      projectDir: '/tmp/project-best',
      currentBuildId: 'build-best',
      fileCount: 1,
      buildModel: 'deepseek-v4-pro',
      isFollowUp: false,
      sendAll: vi.fn(),
      creditSystemActive: true,
      allTools: [],
      setPreviewState: vi.fn().mockResolvedValue(undefined),
      log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    });

    expect(mocks.syncPreviewStateAfterValidation).toHaveBeenCalledWith(expect.objectContaining({
      validationResult: expect.objectContaining({ valid: false }),
    }));
  });
});

describe('billing inputs', () => {
  it('announces an incomplete uncharged attempt without hiding its ready preview or later replacing its warning', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    mocks.runBundlerPhase.mockResolvedValueOnce({ skipped: 'no-build-script', validation: { ok: true } });
    evaluateBuildOutcomeMock.mockReturnValueOnce({ outcome: 'incomplete', consumeTurn: false, chargeMetered: false });
    const args = baseArgs({ doneEvent: { reason: 'stuck_repetition' } });

    await handleSuccessfulBuild(args);
    await postDoneTailSettled(args.session);

    expect(args.sendAll).toHaveBeenCalledWith('completion', expect.objectContaining({
      status: 'incomplete',
      buildOutcome: 'incomplete',
      summary: expect.stringContaining('did not finish'),
    }));
    expect(args.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({
      buildIncomplete: true,
      buildOutcome: 'incomplete',
      previewState: expect.objectContaining({ status: 'ready' }),
    }));
    expect(args.sendAll).not.toHaveBeenCalledWith('completion', expect.objectContaining({ status: 'success' }));
    expect(mocks.buildCompletionSummary).not.toHaveBeenCalled();
    expect(mocks.debitBuildCredits).toHaveBeenCalledWith(
      args.session, args.buildModel, false, args.sendAll, true,
      { outcome: 'incomplete', consumeTurn: false, chargeMetered: false }, { log: args.log },
    );
  });

  it('passes the bundler verdict as buildSuccess instead of a forged true', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'dist/index.html', baseDir: 'dist' });
    mocks.runBundlerPhase.mockResolvedValueOnce({ buildResult: { success: true }, validation: { ok: true } });

    await handleSuccessfulBuild(baseArgs());

    expect(evaluateBuildOutcomeMock).toHaveBeenCalledWith(expect.objectContaining({
      buildSuccess: true, qaReady: true, doneReason: 'complete',
    }));
  });

  it('reports no build verdict for a scaffold without a build step', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    mocks.runBundlerPhase.mockResolvedValueOnce({ skipped: 'no-build-script', validation: { ok: true } });

    await handleSuccessfulBuild(baseArgs({ doneEvent: { reason: 'build-timeout', salvaged: true } }));

    expect(evaluateBuildOutcomeMock).toHaveBeenCalledWith(expect.objectContaining({
      buildSuccess: undefined, doneReason: 'build-timeout',
    }));
  });

  it('counts a repaired rebuild as a passing build', async () => {
    mocks.runValidationPhase.mockResolvedValue({ ...passingValidation, repairAttempts: 1 });
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'dist/index.html', baseDir: 'dist' });
    mocks.runBundlerPhase.mockResolvedValueOnce({ buildResult: { success: false, error: 'tsc' } });

    await handleSuccessfulBuild(baseArgs());

    expect(evaluateBuildOutcomeMock).toHaveBeenCalledWith(expect.objectContaining({ buildSuccess: true }));
  });
});

function eventOrder(sendAll: ReturnType<typeof vi.fn>, pick: (event: string, payload: Record<string, unknown>) => boolean) {
  return sendAll.mock.calls
    .map(([event, payload], index) => ({ event, payload, index }))
    .filter(({ event, payload }) => pick(event, payload));
}

describe('ready-early protocol', () => {
  it('announces the preview after the bundler and before the browser pass, then runs the quality pass to done', async () => {
    mocks.runValidationPhase.mockResolvedValue({ ...passingValidation, repairAttempts: 1 });
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'dist/index.html', baseDir: 'dist' });
    mocks.runBundlerPhase.mockResolvedValueOnce({
      buildResult: { success: true },
      validation: { ok: true, entry: 'dist/index.html', baseDir: 'dist' },
    });
    const sendAll = vi.fn();
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      projectType: 'built-frontend', qaReady: true, buildLedger: [], followUpHistory: [],
      buildStartedAt: Date.now() - 60_000,
    };

    await handleSuccessfulBuild(baseArgs({ session, sendAll }));

    const [ready] = eventOrder(sendAll, (event) => event === 'preview-ready-early');
    expect(ready.payload).toEqual({
      projectId: 'project-1',
      previewState: { status: 'ready', proxyMode: false, entry: 'dist/index.html' },
      isFollowUp: false,
      sinceBuildStartMs: expect.any(Number),
    });
    // Ready is announced before the repair loop's browser smoke starts.
    expect(ready.index).toBeLessThan(sendAll.mock.calls.length);
    expect(mocks.runValidationPhase.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.runBundlerPhase.mock.invocationCallOrder[0]);
    const passEvents = eventOrder(sendAll, (event) => event === 'quality-pass').map((e) => e.payload);
    expect(passEvents[0]).toEqual({ projectId: 'project-1', phase: 'started', readyEarly: true });
    expect(passEvents.at(-1)).toMatchObject({ phase: 'finished', result: 'patched', patched: true, repairAttempts: 1 });
    const [done] = eventOrder(sendAll, (event) => event === 'done');
    const finished = eventOrder(sendAll, (event, payload) => event === 'quality-pass' && payload.phase === 'finished')[0];
    expect(ready.index).toBeLessThan(finished.index);
    expect(finished.index).toBeLessThan(done.index);
    expect(done.payload.previewState).toEqual(ready.payload.previewState);
  });

  it('does not announce a tree the bundler rejected', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'dist/index.html', baseDir: 'dist' });
    mocks.runBundlerPhase.mockResolvedValueOnce({ buildResult: { success: false, error: 'tsc' } });
    const sendAll = vi.fn();
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      projectType: 'built-frontend', qaReady: true, buildLedger: [], followUpHistory: [], lastBuildError: 'tsc',
    };

    await handleSuccessfulBuild(baseArgs({ session, sendAll }));

    expect(sendAll).not.toHaveBeenCalledWith('preview-ready-early', expect.anything());
    expect(sendAll).toHaveBeenCalledWith('quality-pass', { projectId: 'project-1', phase: 'started', readyEarly: false });
  });

  it('reports a rolled-back quality pass before the rollback is delivered', async () => {
    mocks.runValidationPhase.mockResolvedValue({
      valid: false, files: [{ path: 'src/App.tsx' }], warnings: ['boom'], rolledBack: true, repairAttempts: 2,
    });
    mocks.handleRollback.mockImplementationOnce(async ({ sendAll }) => {
      sendAll('done', { projectId: 'project-1', qaFailed: true, reason: 'rolled-back' });
      return true;
    });
    mocks.runBundlerPhase.mockResolvedValueOnce({ buildResult: { success: true }, validation: { ok: true } });
    const sendAll = vi.fn();

    await handleSuccessfulBuild(baseArgs({ sendAll, isFollowUp: true }));

    const finished = eventOrder(sendAll, (event, payload) => event === 'quality-pass' && payload.phase === 'finished')[0];
    const [done] = eventOrder(sendAll, (event) => event === 'done');
    expect(finished.payload).toMatchObject({ result: 'rolled-back', patched: false, repairAttempts: 2 });
    expect(finished.index).toBeLessThan(done.index);
    expect(sendAll).not.toHaveBeenCalledWith('completion', expect.anything());
  });
});

describe('work deferred past done', () => {
  it('ships done with the fallback line and patches in the summarizer sentence afterwards', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    let resolveSummary: (value: string) => void = () => {};
    mocks.buildCompletionSummary.mockReturnValue(new Promise<string>((resolve) => { resolveSummary = resolve; }));
    const sendAll = vi.fn();
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      qaReady: true, buildLedger: [], followUpHistory: [], buildStartedAt: 1000,
      lastBuildOutcome: null as null | Record<string, unknown>,
    };

    await handleSuccessfulBuild(baseArgs({ session, sendAll }));

    expect(sendAll).toHaveBeenCalledWith('completion', expect.objectContaining({
      summary: 'Project built successfully with 1 file(s)',
    }));
    expect(sendAll).toHaveBeenCalledWith('done', expect.any(Object));
    expect(mocks.debitBuildCredits).toHaveBeenCalledTimes(1);
    expect(session._buildCompletionSummary).toBe('Project built successfully with 1 file(s)');
    expect(sendAll).not.toHaveBeenCalledWith('completion-summary', expect.anything());

    // The turn's finally has recorded the outcome by the time the summarizer answers.
    session.lastBuildOutcome = { status: 'completed', summary: 'Project built successfully with 1 file(s)' };
    resolveSummary('Built a ceramics shop with a cart.');
    await postDoneTailSettled(session);

    expect(sendAll).toHaveBeenCalledWith('completion-summary', { projectId: 'project-1', summary: 'Built a ceramics shop with a cart.' });
    expect(session.lastBuildOutcome).toMatchObject({ status: 'completed', summary: 'Built a ceramics shop with a cart.' });
    expect(mocks.persistSuccessfulBuildArtifacts).toHaveBeenCalledWith(expect.objectContaining({ summary: 'Built a ceramics shop with a cart.' }));
    // Billing happened once, before the tail; nothing in the tail touches it.
    expect(mocks.debitBuildCredits).toHaveBeenCalledTimes(1);
  });

  it('stands in for images before the commit and generates them after done', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    mocks.standInRequests.push({ prompt: 'hero', path: 'public/images/hero.webp', width: 1216, height: 832 });
    const sendAll = vi.fn();
    let doneBeforeImages = false;
    mocks.runDeferredImagePass.mockImplementationOnce(async () => {
      doneBeforeImages = sendAll.mock.calls.some(([event]) => event === 'done');
      return { generated: ['public/images/hero.webp'], failed: [] };
    });
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      qaReady: true, buildLedger: [], followUpHistory: [],
    };

    await handleSuccessfulBuild(baseArgs({ session, sendAll }));
    await postDoneTailSettled(session);

    expect(mocks.runBuildImagesPhase).toHaveBeenCalledWith(expect.objectContaining({ generateImage: expect.any(Function) }));
    expect(mocks.runBuildImagesPhase.mock.invocationCallOrder[0]).toBeLessThan(mocks.completeProjectAndCommit.mock.invocationCallOrder[0]);
    expect(mocks.runDeferredImagePass).toHaveBeenCalledWith(expect.objectContaining({
      requests: mocks.standInRequests,
      signal: expect.any(AbortSignal),
    }));
    expect(doneBeforeImages).toBe(true);
  });

  it('skips the summarizer and the images for a build that failed QA', async () => {
    mocks.runValidationPhase.mockResolvedValue({ ...passingValidation, valid: false, warnings: ['Browser preview check failed: browser-runtime-error — boom'] });
    mocks.syncPreviewStateAfterValidation.mockImplementation(async ({ session }) => {
      session.qaReady = false;
      return { ok: false, reason: 'qa-failed' };
    });
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      qaReady: true, buildLedger: [], followUpHistory: [],
    };

    await handleSuccessfulBuild(baseArgs({ session, isFollowUp: true }));
    await postDoneTailSettled(session);

    expect(mocks.buildCompletionSummary).not.toHaveBeenCalled();
    expect(mocks.runDeferredImagePass).not.toHaveBeenCalled();
    expect(mocks.persistSuccessfulBuildArtifacts).toHaveBeenCalledTimes(1);
    mocks.syncPreviewStateAfterValidation.mockReset();
  });
});

describe('advisory review after done', () => {
  it('runs the scheduled review in the tail, after done and after the images', async () => {
    mocks.runValidationPhase.mockResolvedValue(passingValidation);
    mocks.syncPreviewStateAfterValidation.mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    const sendAll = vi.fn();
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      qaReady: true, buildLedger: [], followUpHistory: [],
    };
    const review = vi.fn(async () => {
      expect(sendAll.mock.calls.some(([event]) => event === 'done')).toBe(true);
      expect(mocks.runDeferredImagePass).toHaveBeenCalledTimes(1);
      return { verdict: 'PASS', issues: 'none', raw: '', metrics: {} };
    });
    scheduleAdvisoryReview(session, { review });

    await handleSuccessfulBuild(baseArgs({ session, sendAll }));
    await postDoneTailSettled(session);

    expect(review).toHaveBeenCalledTimes(1);
    expect(sendAll).toHaveBeenCalledWith('quality-pass', expect.objectContaining({ step: 'review', verdict: 'PASS' }));
    expect(takeAdvisoryReview(session)).toBeNull();
  });

  it('drops the review for a build that was not delivered', async () => {
    mocks.runValidationPhase.mockResolvedValue({ ...passingValidation, valid: false, warnings: ['Browser preview check failed: browser-runtime-error — boom'] });
    mocks.syncPreviewStateAfterValidation.mockImplementation(async ({ session }) => {
      session.qaReady = false;
      return { ok: false, reason: 'qa-failed' };
    });
    const session = {
      sessionId: 'session-1', projectId: 'project-1', projectDir: '/tmp/project-1',
      qaReady: true, buildLedger: [], followUpHistory: [],
    };
    const review = vi.fn();
    scheduleAdvisoryReview(session, { review });

    await handleSuccessfulBuild(baseArgs({ session, isFollowUp: true }));
    await postDoneTailSettled(session);

    expect(review).not.toHaveBeenCalled();
    expect(takeAdvisoryReview(session)).toBeNull();
    mocks.syncPreviewStateAfterValidation.mockReset();
  });
});
