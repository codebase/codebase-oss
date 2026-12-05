import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  probePreviewHealthy: vi.fn(),
  smokePreview: vi.fn(),
  startServer: vi.fn().mockResolvedValue(undefined),
  allocateAvailablePort: vi.fn().mockResolvedValue(9100),
}));

vi.mock('../services/processManager.js', () => ({
  allocateAvailablePort: mocks.allocateAvailablePort,
  getServerBasePath: () => '',
  startServer: mocks.startServer,
}));
vi.mock('../agent/sessionManager.js', () => ({ persistSession: vi.fn() }));
vi.mock('../agent/previewHealthProbe.js', () => ({ probePreviewHealthy: mocks.probePreviewHealthy }));
vi.mock('../agent/previewSmokeTest.js', () => ({ smokePreview: mocks.smokePreview }));

// @ts-expect-error -- plain JS module
import { startPostBuildPreview } from '../agent/nativeStream/postBuildPreview.js';

function run(session: Record<string, unknown>) {
  const sendAll = vi.fn();
  const setPreviewState = vi.fn().mockResolvedValue(undefined);
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() };
  const done = startPostBuildPreview({
    session,
    projectId: 'project-1',
    projectDir: '/tmp/project-1',
    valid: true,
    sendAll,
    setPreviewState,
    log,
  });
  return { done, sendAll, setPreviewState, log };
}

async function settle() {
  // The probe is fire-and-forget; let its promise chain drain.
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('post-completion preview probe', () => {
  it('reports a broken page as preview-degraded without touching the QA verdict', async () => {
    mocks.probePreviewHealthy.mockResolvedValue({ healthy: true, latencyMs: 12, status: 200 });
    mocks.smokePreview.mockResolvedValue({ ok: false, reason: 'empty-body', evidence: 'no content' });
    const session = { sessionId: 's', projectType: 'node-backend', qaReady: true, lastBuildFailure: null };

    const { done, sendAll, setPreviewState } = run(session);
    await done;
    await settle();

    expect(sendAll).toHaveBeenCalledWith('server-started', { port: 9100, projectId: 'project-1' });
    expect(sendAll).toHaveBeenCalledWith('preview-degraded', expect.objectContaining({
      projectId: 'project-1',
      port: 9100,
      stage: 'smoke',
      reason: 'empty-body',
      evidence: 'no content',
    }));
    expect(sendAll).not.toHaveBeenCalledWith('preview-smoke-failed', expect.anything());
    // Billing and the terminal verdict were decided before this probe ran.
    expect(session.qaReady).toBe(true);
    expect(session.lastBuildFailure).toBeNull();
    expect(session.previewDegraded).toMatchObject({ stage: 'smoke', reason: 'empty-body' });
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
  });

  it('reports an unhealthy server the same way', async () => {
    mocks.probePreviewHealthy.mockResolvedValue({ healthy: false, reason: 'timeout' });
    const session = { sessionId: 's', projectType: 'fullstack', qaReady: true, lastBuildFailure: null };

    const { done, sendAll } = run(session);
    await done;
    await settle();

    expect(sendAll).toHaveBeenCalledWith('preview-degraded', expect.objectContaining({
      stage: 'health',
      reason: 'timeout',
    }));
    expect(sendAll).not.toHaveBeenCalledWith('preview-unhealthy', expect.anything());
    expect(session.qaReady).toBe(true);
    expect(session.lastBuildFailure).toBeNull();
    expect(mocks.smokePreview).not.toHaveBeenCalled();
  });

  it('stays silent when the started preview serves', async () => {
    mocks.probePreviewHealthy.mockResolvedValue({ healthy: true, latencyMs: 8, status: 200 });
    mocks.smokePreview.mockResolvedValue({ ok: true });
    const session = { sessionId: 's', projectType: 'nextjs', devServerPort: 4173, qaReady: true };

    const { done, sendAll } = run(session);
    await done;
    await settle();

    expect(sendAll).toHaveBeenCalledWith('preview-healthy', expect.objectContaining({ port: 4173 }));
    expect(sendAll).not.toHaveBeenCalledWith('preview-degraded', expect.anything());
    expect(session.previewDegraded).toBeUndefined();
  });
});
