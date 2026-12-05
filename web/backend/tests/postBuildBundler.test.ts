import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const smokePreviewInBrowserMock = vi.hoisted(() => vi.fn());
vi.mock('../agent/previewSmokeTest.js', () => ({
  previewCapabilitiesFromSession: vi.fn(() => undefined),
  previewIntentFromSession: vi.fn(() => ({ kind: 'generic' })),
  smokePreviewInBrowser: smokePreviewInBrowserMock,
}));

// @ts-expect-error — plain JS module
import { runPostBuildBundler } from '../agent/build/postBuildBundler.js';

const tempDirs: string[] = [];

async function createProjectDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'codebase-post-build-'));
  tempDirs.push(dir);
  return dir;
}

function createHarness(overrides = {}) {
  const session = {
    sessionId: 'session-1',
    model: 'MiniMax-M2.7',
    scaffoldId: 'scaffold-react',
    projectType: 'built-frontend',
    ...overrides,
  };
  const sendAll = vi.fn();
  const log = { info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const setPreviewState = vi.fn().mockResolvedValue(true);
  const startBuildTimelinePhase = vi.fn(() => 'phase-token');
  const finishBuildTimelinePhase = vi.fn();

  return {
    session,
    sendAll,
    log,
    setPreviewState,
    startBuildTimelinePhase,
    finishBuildTimelinePhase,
  };
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('runPostBuildBundler', () => {
  it('downgrades built-frontend projects without package.json to static', async () => {
    const projectDir = await createProjectDir();
    const harness = createHarness();

    const result = await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
    });

    expect(result).toEqual({ skipped: 'no-package' });
    expect(harness.session.projectType).toBe('static');
    expect(harness.log.info).toHaveBeenCalledWith(
      'Project type downgraded to static (no package.json)',
      { sessionId: 'session-1' },
    );
  });

  it('returns the static serving shape for a project without a build script', async () => {
    const projectDir = await createProjectDir();
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: {} }));
    await writeFile(path.join(projectDir, 'index.html'), '<html></html>');
    const harness = createHarness({ scaffoldId: 'scaffold-vanilla', projectType: 'static' });

    const result = await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
    });

    expect(result).toEqual({
      skipped: 'no-build-script',
      validation: { ok: true, entry: 'index.html', baseDir: '' },
    });
    expect(harness.setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'ready', entry: 'index.html' }),
    }));
  });

  it('reports no validation for a static project that has no index.html yet', async () => {
    const projectDir = await createProjectDir();
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({ scripts: {} }));
    const harness = createHarness({ scaffoldId: 'scaffold-vanilla', projectType: 'static' });

    const result = await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
    });

    expect(result).toEqual({ skipped: 'no-build-script', validation: null });
    expect(harness.setPreviewState).not.toHaveBeenCalled();
  });

  it('writes failed preview state when npm build fails', async () => {
    const projectDir = await createProjectDir();
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
      scripts: { build: 'vite build' },
    }));
    const harness = createHarness();
    const captureErrorFn = vi.fn();
    const validateBuildFn = vi.fn();
    const gitCommitFn = vi.fn();

    await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
      buildProjectFn: vi.fn().mockResolvedValue({
        success: false,
        error: 'vite failed',
        duration: 12,
      }),
      captureErrorFn,
      validateBuildFn,
      gitCommitFn,
    });

    // A failed build short-circuits: stale dist/ output is never validated
    // into a ready preview, and no "build: generate dist/" version is saved.
    expect(validateBuildFn).not.toHaveBeenCalled();
    expect(gitCommitFn).not.toHaveBeenCalled();
    expect(harness.setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({
        status: 'failed',
        error: expect.objectContaining({ reason: 'build-error' }),
      }),
    }));
    expect(harness.session.qaReady).toBe(false);
    expect(harness.session.lastBuildError).toContain('vite failed');
    expect(harness.finishBuildTimelinePhase).toHaveBeenCalledWith('phase-token', expect.objectContaining({
      success: false,
      durationMs: 12,
    }));
    expect(harness.setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
    expect(captureErrorFn).toHaveBeenCalledOnce();
  });

  it('typechecks (no prod build, no preview restart) for live proxy-mode previews', async () => {
    const projectDir = await createProjectDir();
    await mkdir(path.join(projectDir, '.codebase'));
    await mkdir(path.join(projectDir, 'node_modules', 'typescript', 'bin'), { recursive: true });
    await mkdir(path.join(projectDir, 'node_modules', '.bin'), { recursive: true });
    await writeFile(path.join(projectDir, 'tsconfig.json'), '{}');
    await writeFile(
      path.join(projectDir, 'node_modules', 'typescript', 'bin', 'tsc'),
      'process.exit(0);\n',
    );
    await writeFile(
      path.join(projectDir, 'node_modules', '.bin', 'tsc'),
      'process.exit(1);\n',
    );
    await writeFile(path.join(projectDir, '.codebase', 'scaffold-manifest.json'), JSON.stringify({
      scaffoldId: 'scaffold-next',
      previewMode: 'proxy',
    }));
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
      scripts: { build: 'next build' },
    }));
    const harness = createHarness({
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 4173,
    });
    const buildProjectFn = vi.fn().mockResolvedValue({ success: true, duration: 20 });
    const validateBuildFn = vi.fn().mockResolvedValue({
      ok: true,
      proxyMode: true,
      proxyPort: 4173,
      entry: '',
      baseDir: '',
    });
    const stopPreviewFn = vi.fn().mockResolvedValue(undefined);
    const restartPreviewFn = vi.fn().mockResolvedValue(4173);
    const gitCommitFn = vi.fn().mockResolvedValue(undefined);

    const result = await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
      buildProjectFn,
      validateBuildFn,
      stopPreviewFn,
      restartPreviewFn,
      gitCommitFn,
    });

    expect(result).toMatchObject({ buildResult: { success: true } });
    // New contract (typecheck swap): the proxy-mode path runs `tsc --noEmit`
    // instead of a full production build — the dev server IS the preview and
    // a prod build would clobber its .next. No build, no stop/restart churn;
    // the authoritative production build belongs to the publish gate.
    expect(buildProjectFn).not.toHaveBeenCalled();
    expect(stopPreviewFn).not.toHaveBeenCalled();
    expect(restartPreviewFn).not.toHaveBeenCalled();
    expect(validateBuildFn).toHaveBeenCalledWith(expect.objectContaining({
      proxyPort: 4173,
    }));
    // The bundler phase is the static gate only. The repair loop smokes this
    // same tree seconds later; a second browser pass here only delayed it.
    expect(smokePreviewInBrowserMock).not.toHaveBeenCalled();
    expect(result.validation).toMatchObject({ ok: true, proxyMode: true, proxyPort: 4173 });
    expect(harness.sendAll).toHaveBeenCalledWith('progress', expect.objectContaining({
      data: 'build-proxy-preview-qa',
    }));
    expect(harness.session.qaReady).toBe(true);
  });

  it('marks a live built-frontend preview ready from the static validator alone', async () => {
    const projectDir = await createProjectDir();
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
      scripts: { build: 'vite build' },
    }));
    const harness = createHarness({
      devServerPort: 4173,
    });
    const gitCommitFn = vi.fn().mockResolvedValue(undefined);

    const result = await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
      buildProjectFn: vi.fn().mockResolvedValue({ success: true, duration: 20 }),
      validateBuildFn: vi.fn().mockResolvedValue({ ok: true }),
      gitCommitFn,
    });

    expect(smokePreviewInBrowserMock).not.toHaveBeenCalled();
    expect(result.validation).toEqual({ ok: true });
    expect(harness.session.qaReady).toBe(true);
    expect(harness.setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      previewState: expect.objectContaining({ status: 'ready' }),
    }));
  });

  it('normalizes successful build output and commits only after QA passes', async () => {
    const projectDir = await createProjectDir();
    await writeFile(path.join(projectDir, 'package.json'), JSON.stringify({
      scripts: { build: 'vite build' },
    }));
    await mkdir(path.join(projectDir, 'build'));
    await writeFile(path.join(projectDir, 'build', 'index.html'), '<html></html>');
    const harness = createHarness();
    const gitCommitFn = vi.fn().mockResolvedValue(undefined);

    await runPostBuildBundler({
      ...harness,
      projectId: 'project-1',
      projectDir,
      currentBuildId: 'build-1',
      buildProjectFn: vi.fn().mockResolvedValue({ success: true, duration: 20 }),
      validateBuildFn: vi.fn().mockResolvedValue({ ok: true }),
      gitCommitFn,
    });

    expect(await readFile(path.join(projectDir, 'dist', 'index.html'), 'utf-8')).toBe('<html></html>');
    expect(harness.session.qaReady).toBe(true);
    expect(harness.setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1',
      previewState: expect.objectContaining({ status: 'ready' }),
    }));
    expect(gitCommitFn).toHaveBeenCalledWith(projectDir, 'build: generate dist/');
  });
});
