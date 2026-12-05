/**
 * Scaffold Baseline Preview — pure helper tests.
 *
 * Exercises shipScaffoldBaseline() with injected fakes for the validator
 * and Convex setPreviewState mutation. Covers: static baseline validation,
 * manifest-driven dev-server baseline, graceful skips, and non-fatal Convex
 * failures.
 */
import { describe, it, expect, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { shipScaffoldBaseline } from '../agent/scaffoldBaselinePreview.js';

type Validation = { ok: boolean; reason?: string; entry?: string; baseDir?: string };

function makeDeps(opts: {
  scaffoldId?: string | null;
  validation?: Validation;
  validateThrows?: boolean;
  setPreviewStateThrows?: boolean;
  buildId?: string;
  startDevServer?: ReturnType<typeof vi.fn>;
  allocatePort?: ReturnType<typeof vi.fn>;
  getRunningPort?: ReturnType<typeof vi.fn>;
}) {
  const setPreviewState = vi.fn(async () => {
    if (opts.setPreviewStateThrows) throw new Error('Convex unreachable');
  });
  const validate = vi.fn(async () => {
    if (opts.validateThrows) throw new Error('validator crashed');
    return opts.validation ?? { ok: true, entry: 'index.html', baseDir: '.' };
  });
  return {
    projectId: 'proj-1',
    projectDir: '/tmp/proj-1',
    scaffoldId: opts.scaffoldId === undefined ? 'scaffold-vanilla' : opts.scaffoldId,
    buildId: opts.buildId,
    validate,
    setPreviewState,
    log: { info: vi.fn(), warn: vi.fn(), debug: vi.fn() },
    startDevServer: opts.startDevServer,
    allocatePort: opts.allocatePort,
    getRunningPort: opts.getRunningPort,
    // Fake projectDir has no node_modules/.bin; the real check would
    // (correctly) refuse to ship a doomed dev server.
    checkDevServerBinary: () => ({ ready: true }),
  };
}

describe('shipScaffoldBaseline', () => {
  it('skips when no scaffoldId is set', async () => {
    const deps = makeDeps({ scaffoldId: null });
    const r = await shipScaffoldBaseline(deps);
    expect(r.shipped).toBe(false);
    expect(r.reason).toBe('scaffold-not-supported-baseline');
    expect(deps.validate).not.toHaveBeenCalled();
    expect(deps.setPreviewState).not.toHaveBeenCalled();
  });

  it('requires dev-server deps for manifest previewCommand scaffolds', async () => {
    for (const sc of ['scaffold-react', 'scaffold-next']) {
      const deps = makeDeps({ scaffoldId: sc });
      const r = await shipScaffoldBaseline(deps);
      expect(r.shipped).toBe(false);
      expect(r.reason).toBe('dev-server-deps-missing');
      expect(deps.validate).not.toHaveBeenCalled();
    }
  });

  it('ships manifest-driven dev-server preview for Vite/Next scaffolds', async () => {
    const startDevServer = vi.fn(async () => 4173);
    const allocatePort = vi.fn(() => 4173);
    const deps = makeDeps({
      scaffoldId: 'scaffold-react',
      buildId: 'build-123',
      startDevServer,
      allocatePort,
    });

    const r = await shipScaffoldBaseline(deps);

    expect(r.shipped).toBe(true);
    expect(r.mode).toBe('dev-server');
    expect(r.port).toBe(4173);
    expect(r.buildId).toBe('build-123');
    expect(startDevServer).toHaveBeenCalledTimes(1);
    const startArgs = startDevServer.mock.calls[0];
    expect(startArgs[0]).toBe('proj-1');
    expect(startArgs[2]).toBe(4173);
    expect(startArgs[3].manifest.previewCommand).toContain('npm run dev');

    const stateArgs = (deps.setPreviewState as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(stateArgs.previewState.proxyMode).toBe(true);
    expect(stateArgs.previewState.proxyPort).toBe(4173);
    expect(stateArgs.previewState.buildId).toBe('build-123');
  });

  it('reuses an existing manifest dev server without restarting it', async () => {
    const startDevServer = vi.fn(async () => 4173);
    const allocatePort = vi.fn(() => 4173);
    const getRunningPort = vi.fn(() => 4900);
    const deps = makeDeps({
      scaffoldId: 'scaffold-next',
      startDevServer,
      allocatePort,
      getRunningPort,
    });

    const r = await shipScaffoldBaseline(deps);

    expect(r.shipped).toBe(true);
    expect(r.mode).toBe('dev-server');
    expect(r.port).toBe(4900);
    expect(startDevServer).not.toHaveBeenCalled();
    expect(allocatePort).not.toHaveBeenCalled();
  });

  it('ships scaffold-vanilla through the static-serve preview path', async () => {
    const startDevServer = vi.fn(async () => 4174);
    const allocatePort = vi.fn(() => 4174);
    const deps = makeDeps({ startDevServer, allocatePort });
    const r = await shipScaffoldBaseline(deps);
    expect(r.shipped).toBe(true);
    expect(r.mode).toBe('static-serve');
    expect(r.port).toBe(4174);
    expect(r.buildId).toBe('proj-1-scaffold-baseline');
    expect(deps.validate).not.toHaveBeenCalled();
    expect(startDevServer).toHaveBeenCalledWith('proj-1', '/tmp/proj-1', 4174, expect.objectContaining({
      staticServe: true,
    }));
    expect(deps.setPreviewState).toHaveBeenCalledTimes(1);
    const args = (deps.setPreviewState as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(args.projectId).toBe('proj-1');
    expect(args.previewState.status).toBe('ready');
    expect(args.previewState.proxyMode).toBe(true);
    expect(args.previewState.proxyPort).toBe(4174);
    expect(args.previewState.buildId).toBe('proj-1-scaffold-baseline');
  });

  it('requires static-serve deps for static scaffolds', async () => {
    const deps = makeDeps({ validation: { ok: false, reason: 'missing-entry' } });
    const r = await shipScaffoldBaseline(deps);
    expect(r.shipped).toBe(false);
    expect(r.reason).toBe('static-serve-deps-missing');
    expect(deps.setPreviewState).not.toHaveBeenCalled();
  });

  it('treats a Convex setPreviewState throw as non-fatal — baseline still shipped', async () => {
    const deps = makeDeps({
      setPreviewStateThrows: true,
      startDevServer: vi.fn(async () => 4174),
      allocatePort: vi.fn(() => 4174),
    });
    const r = await shipScaffoldBaseline(deps);
    expect(r.shipped).toBe(true);
    expect(r.mode).toBe('static-serve');
  });

  it('returns shipped:false when static-serve startup throws — caller falls back to LLM stream', async () => {
    const deps = makeDeps({
      startDevServer: vi.fn(async () => { throw new Error('port unavailable'); }),
      allocatePort: vi.fn(() => 4174),
    });
    const r = await shipScaffoldBaseline(deps);
    expect(r.shipped).toBe(false);
    expect(r.reason).toBe('static-serve-failed');
    expect(deps.setPreviewState).not.toHaveBeenCalled();
  });

  it('reuses an existing static server without restarting it', async () => {
    const startDevServer = vi.fn(async () => 4174);
    const allocatePort = vi.fn(() => 4174);
    const deps = makeDeps({
      startDevServer,
      allocatePort,
      getRunningPort: vi.fn(() => 4901),
    });
    const r = await shipScaffoldBaseline(deps);
    expect(r.shipped).toBe(true);
    expect(r.mode).toBe('static-serve');
    expect(r.port).toBe(4901);
    expect(startDevServer).not.toHaveBeenCalled();
    expect(allocatePort).not.toHaveBeenCalled();
  });
});
