import { beforeEach, describe, expect, it, vi } from 'vitest';

const validateMock = vi.hoisted(() => vi.fn());
const smokePreviewInBrowserMock = vi.hoisted(() => vi.fn());

vi.mock('../codex/buildValidator.js', () => ({
  validate: validateMock,
}));

vi.mock('../agent/previewSmokeTest.js', () => ({
  previewCapabilitiesFromSession: vi.fn((session) => (
    session?.scaffoldId === 'scaffold-game' ? ['game'] : undefined
  )),
  previewIntentFromSession: vi.fn(() => ({ kind: 'generic' })),
  smokePreviewInBrowser: smokePreviewInBrowserMock,
}));

// @ts-expect-error — plain JS module
import { validateAndSyncPreviewState } from '../agent/nativeStream/previewStateSync.js';

beforeEach(() => {
  validateMock.mockReset();
  smokePreviewInBrowserMock.mockReset();
});

describe('native stream preview state sync', () => {
  it('syncs a previously browser-verified tree without running duplicate GUI QA', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: '',
      baseDir: '',
      proxyMode: true,
      proxyPort: 4173,
    });
    smokePreviewInBrowserMock.mockResolvedValue({
      ok: false,
      reason: 'browser-runtime-error',
      evidence: 'This duplicate smoke must not run.',
    });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        scaffoldId: 'scaffold-next',
        projectType: 'nextjs',
        devServerPort: 4173,
      },
      projectId: 'project-next',
      projectDir: '/tmp/project-next',
      currentBuildId: 'build-next',
      setPreviewState,
      skipBrowserSmoke: true,
    });

    expect(validation.ok).toBe(true);
    expect(smokePreviewInBrowserMock).not.toHaveBeenCalled();
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({
        status: 'ready',
        proxyMode: true,
        proxyPort: 4173,
      }),
    }));
  });

  it('skips backend preview-route browser QA for temp harness projects', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: 'dist/index.html',
      baseDir: 'dist',
      proxyMode: false,
    });
    smokePreviewInBrowserMock.mockResolvedValue({
      ok: false,
      reason: 'browser-route-error',
    });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        _harnessMode: true,
        scaffoldId: 'scaffold-react',
        projectType: 'built-frontend',
        devServerPort: 4173,
      },
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      currentBuildId: 'build-1',
      setPreviewState,
    });

    expect(validation.ok).toBe(true);
    expect(smokePreviewInBrowserMock).not.toHaveBeenCalled();
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      previewState: expect.objectContaining({ status: 'ready' }),
    }));
  });

  it('still browser-smokes registered live preview projects', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: '',
      baseDir: '',
      proxyMode: true,
      proxyPort: 4173,
    });
    smokePreviewInBrowserMock.mockResolvedValue({
      ok: false,
      reason: 'browser-route-error',
      evidence: '404 document',
    });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        scaffoldId: 'scaffold-react',
        projectType: 'built-frontend',
        devServerPort: 4173,
      },
      projectId: 'project-1',
      projectDir: '/tmp/project-1',
      currentBuildId: 'build-1',
      setPreviewState,
    });

    expect(smokePreviewInBrowserMock).toHaveBeenCalledWith(expect.objectContaining({
      url: 'http://127.0.0.1:3001/preview/project-1/',
      maxRoutes: 4,
      auditProfile: 'delivery',
    }));
    expect(validation).toMatchObject({
      ok: false,
      reason: 'browser-route-error',
      buildLog: '404 document',
    });
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
  });

  it('browser-smokes static games with an explicit game capability', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: 'index.html',
      baseDir: '',
      proxyMode: false,
    });
    smokePreviewInBrowserMock.mockResolvedValue({
      ok: false,
      reason: 'browser-runtime-error',
      evidence: 'TypeError: k.solid is not a function',
    });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        scaffoldId: 'scaffold-game',
        projectType: 'static',
        originalPrompt: '',
      },
      projectId: 'game-1',
      projectDir: '/tmp/game-1',
      currentBuildId: 'build-game-1',
      setPreviewState,
    });

    expect(smokePreviewInBrowserMock).toHaveBeenCalledWith(expect.objectContaining({
      auditProfile: 'delivery',
      expectedCapabilities: ['game'],
      url: 'http://127.0.0.1:3001/preview/game-1/',
    }));
    expect(validation).toMatchObject({
      ok: false,
      reason: 'browser-runtime-error',
      buildLog: 'TypeError: k.solid is not a function',
    });
  });

  it('retries a transient hydration mismatch once through the shared smoke retry policy', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: '',
      baseDir: '',
      proxyMode: true,
      proxyPort: 4173,
    });
    smokePreviewInBrowserMock
      .mockResolvedValueOnce({
        ok: false,
        reason: 'browser-runtime-error',
        evidence: "Hydration failed because the server rendered text didn't match the client.",
      })
      .mockResolvedValueOnce({ ok: true });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        scaffoldId: 'scaffold-next',
        projectType: 'nextjs',
        devServerPort: 4173,
      },
      projectId: 'project-next',
      projectDir: '/tmp/project-next',
      currentBuildId: 'build-next',
      setPreviewState,
      sleepFn,
    });

    expect(validation.ok).toBe(true);
    expect(smokePreviewInBrowserMock).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenCalledTimes(1);
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'ready' }),
    }));
  });

  it('retries one fresh browser after an overall smoke deadline', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: '',
      baseDir: '',
      proxyMode: true,
      proxyPort: 4173,
    });
    smokePreviewInBrowserMock
      .mockResolvedValueOnce({
        ok: false,
        reason: 'browser-smoke-timeout',
        evidence: 'Browser smoke exceeded its 120000ms overall deadline.',
      })
      .mockResolvedValueOnce({ ok: true });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        scaffoldId: 'scaffold-game',
        projectType: 'built-frontend',
        devServerPort: 4173,
      },
      projectId: 'project-game',
      projectDir: '/tmp/project-game',
      currentBuildId: 'build-game',
      setPreviewState,
      sleepFn,
    });

    expect(validation.ok).toBe(true);
    expect(smokePreviewInBrowserMock).toHaveBeenCalledTimes(2);
    expect(sleepFn).toHaveBeenCalledTimes(1);
  });

  it('fails the sync when a smoke timeout outlives its single retry', async () => {
    validateMock.mockResolvedValue({ ok: true, entry: '', baseDir: '', proxyMode: true, proxyPort: 4173 });
    smokePreviewInBrowserMock.mockResolvedValue({
      ok: false,
      reason: 'browser-smoke-timeout',
      partialCleanRoutes: 1,
      evidence: 'Browser smoke exceeded its deadline; 1 route(s) audited clean before the stall.',
    });
    const setPreviewState = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: { scaffoldId: 'scaffold-next', projectType: 'nextjs', devServerPort: 4173 },
      projectId: 'project-next',
      projectDir: '/tmp/project-next',
      currentBuildId: 'build-next',
      setPreviewState,
      sleepFn: vi.fn().mockResolvedValue(undefined),
    });

    expect(smokePreviewInBrowserMock).toHaveBeenCalledTimes(2);
    expect(validation).toMatchObject({ ok: false, reason: 'browser-smoke-timeout' });
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
  });

  it('keeps a persistent hydration mismatch as a hard failure', async () => {
    validateMock.mockResolvedValue({
      ok: true,
      entry: '',
      baseDir: '',
      proxyMode: true,
      proxyPort: 4173,
    });
    const mismatch = {
      ok: false,
      reason: 'browser-runtime-error',
      evidence: 'A tree hydrated but some attributes did not match the server-rendered HTML.',
    };
    smokePreviewInBrowserMock.mockResolvedValue(mismatch);
    const setPreviewState = vi.fn().mockResolvedValue(undefined);

    const validation = await validateAndSyncPreviewState({
      session: {
        scaffoldId: 'scaffold-next',
        projectType: 'nextjs',
        devServerPort: 4173,
      },
      projectId: 'project-next',
      projectDir: '/tmp/project-next',
      currentBuildId: 'build-next',
      setPreviewState,
      sleepFn: vi.fn().mockResolvedValue(undefined),
    });

    expect(smokePreviewInBrowserMock).toHaveBeenCalledTimes(2);
    expect(validation).toMatchObject({
      ok: false,
      reason: 'browser-runtime-error',
    });
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
  });
});
