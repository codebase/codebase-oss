import { describe, expect, it, vi } from 'vitest';
import {
  announcePreviewReadyEarly,
  earlyValidationFromBundler,
  qualityPassEmitter,
  qualityPassResult,
  readyPreviewState,
  // @ts-expect-error — plain JS module
} from '../agent/nativeStream/readyEarly.js';

describe('readyPreviewState', () => {
  it('describes a static tree by its entry', () => {
    expect(readyPreviewState({ projectType: 'static' }, { ok: true, entry: 'index.html', baseDir: '' }))
      .toEqual({ status: 'ready', proxyMode: false, entry: 'index.html' });
  });

  it('describes a live framework preview by its port', () => {
    expect(readyPreviewState({ projectType: 'nextjs' }, { ok: true, proxyMode: true, proxyPort: 4173 }))
      .toEqual({ status: 'ready', proxyMode: true, entry: '', proxyPort: 4173 });
    // Proxy project types stay proxy even when the validator did not say.
    expect(readyPreviewState({ projectType: 'fullstack' }, { ok: true, entry: 'dist/index.html' }))
      .toMatchObject({ proxyMode: true, entry: '' });
  });
});

describe('earlyValidationFromBundler', () => {
  const session = { lastBuildError: null };

  it('passes the bundler verdict through when the build and validator passed', () => {
    const validation = { ok: true, entry: 'dist/index.html', baseDir: 'dist' };
    expect(earlyValidationFromBundler({ bundler: { buildResult: { success: true }, validation }, session })).toBe(validation);
  });

  it('is not ready after a failed build or a failed validator', () => {
    expect(earlyValidationFromBundler({ bundler: { buildResult: { success: false } }, session })).toBeNull();
    expect(earlyValidationFromBundler({ bundler: { buildResult: { success: true }, validation: { ok: false } }, session })).toBeNull();
    expect(earlyValidationFromBundler({ bundler: null, session })).toBeNull();
    expect(earlyValidationFromBundler({ bundler: { skipped: 'no-build-script', validation: null }, session })).toBeNull();
    expect(earlyValidationFromBundler({ bundler: { buildResult: { success: true }, validation: { ok: true } }, session: { lastBuildError: 'x' } })).toBeNull();
  });

  it('leaves the verdict open when nothing validated the tree yet', () => {
    expect(earlyValidationFromBundler({ bundler: { skipped: 'no-package' }, session })).toBeUndefined();
  });
});

describe('announcePreviewReadyEarly', () => {
  const base = {
    projectId: 'p',
    projectDir: '/tmp/p',
    currentBuildId: 'b',
    isFollowUp: false,
    setPreviewState: vi.fn(),
    log: { info: vi.fn(), warn: vi.fn() },
  };

  it('announces the preview with the serving shape the bundler validated', async () => {
    const sendAll = vi.fn();
    const session = { sessionId: 's', projectType: 'built-frontend', buildStartedAt: Date.now() - 5_000 };
    const previewState = await announcePreviewReadyEarly({
      ...base,
      session,
      sendAll,
      bundler: { buildResult: { success: true }, validation: { ok: true, entry: 'dist/index.html', baseDir: 'dist' } },
    });
    expect(previewState).toEqual({ status: 'ready', proxyMode: false, entry: 'dist/index.html' });
    expect(sendAll).toHaveBeenCalledWith('preview-ready-early', expect.objectContaining({
      projectId: 'p',
      previewState,
      isFollowUp: false,
      sinceBuildStartMs: expect.any(Number),
    }));
    expect(session.previewReadyEarlyAt).toEqual(expect.any(Number));
  });

  it('runs the static validator itself when the bundler had nothing to say', async () => {
    const sendAll = vi.fn();
    const validateFn = vi.fn().mockResolvedValue({ ok: true, entry: 'index.html', baseDir: '' });
    const previewState = await announcePreviewReadyEarly({
      ...base,
      session: { sessionId: 's', projectType: 'static' },
      sendAll,
      bundler: { skipped: 'no-package' },
      validateFn,
    });
    expect(validateFn).toHaveBeenCalledWith(expect.objectContaining({ skipBrowserSmoke: true }));
    expect(previewState).toEqual({ status: 'ready', proxyMode: false, entry: 'index.html' });
    expect(sendAll).toHaveBeenCalledWith('preview-ready-early', expect.any(Object));
  });

  it('stays quiet when the tree is not servable', async () => {
    const sendAll = vi.fn();
    const validateFn = vi.fn().mockResolvedValue({ ok: false, reason: 'missing-entry' });
    const result = await announcePreviewReadyEarly({
      ...base,
      session: { sessionId: 's', projectType: 'static' },
      sendAll,
      bundler: { skipped: 'no-package' },
      validateFn,
    });
    expect(result).toBeNull();
    expect(sendAll).not.toHaveBeenCalled();
    const failed = await announcePreviewReadyEarly({
      ...base,
      session: { sessionId: 's', lastBuildError: 'tsc failed' },
      sendAll,
      bundler: { buildResult: { success: false } },
    });
    expect(failed).toBeNull();
    expect(sendAll).not.toHaveBeenCalled();
  });
});

describe('quality pass result', () => {
  it('names how the pass ended', () => {
    const valid = { valid: true, rolledBack: false, repairAttempts: 0 };
    expect(qualityPassResult({ validationResult: valid, deliverable: true, qaReady: true, partial: false })).toBe('clean');
    expect(qualityPassResult({ validationResult: { ...valid, repairAttempts: 2 }, deliverable: true, qaReady: true, partial: false })).toBe('patched');
    expect(qualityPassResult({ validationResult: valid, deliverable: true, qaReady: true, partial: true })).toBe('notes');
    expect(qualityPassResult({ validationResult: { ...valid, rolledBack: true }, deliverable: false, qaReady: true, partial: false })).toBe('rolled-back');
    expect(qualityPassResult({ validationResult: { ...valid, valid: false }, deliverable: false, qaReady: false, partial: false })).toBe('failed');
  });

  it('emits the phase events with a stable payload', () => {
    const sendAll = vi.fn();
    const pass = qualityPassEmitter({ projectId: 'p', sendAll });
    pass.started(true);
    pass.step('checks', 'Checking your app in a real browser…');
    pass.finished({ result: 'patched', repairAttempts: 1, notes: null });
    pass.finished({ result: 'rolled-back', repairAttempts: 2 });
    expect(sendAll.mock.calls).toEqual([
      ['quality-pass', { projectId: 'p', phase: 'started', readyEarly: true }],
      ['quality-pass', { projectId: 'p', phase: 'step', step: 'checks', message: 'Checking your app in a real browser…' }],
      ['quality-pass', { projectId: 'p', phase: 'finished', result: 'patched', patched: true, repairAttempts: 1, notes: null }],
      ['quality-pass', { projectId: 'p', phase: 'finished', result: 'rolled-back', patched: false, repairAttempts: 2, notes: null }],
    ]);
  });
});
