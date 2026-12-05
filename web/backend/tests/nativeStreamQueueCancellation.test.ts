import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(), release: vi.fn().mockResolvedValue(undefined),
  scaffold: vi.fn().mockResolvedValue(undefined), baseline: vi.fn().mockResolvedValue('baseline'),
  model: vi.fn(), persist: vi.fn().mockResolvedValue(undefined),
  buildError: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../lib/env.js', async (original) => {
  const actual = await original<any>();
  return { ...actual, env: { ...actual.env, MAX_CONCURRENT_BUILDS: 1, CODEBASE_PROVIDER_MAX_CONCURRENT_BUILDS: 1 } };
});
vi.mock('../services/autoModelRouter.js', async (original) => ({
  ...(await original<any>()), routeAutoSession: () => null,
  receiptForExplicitModel: () => ({ model: 'd4f', selectedModel: 'd4f' }),
  resolveAutoCapacityOverflow: async ({ receipt }: any) => ({ receipt, rerouted: false }),
}));
vi.mock('../agent/nativeStream/accessGates.js', async (original) => ({
  ...(await original<any>()), runBuildAccessGates: mocks.access,
}));
vi.mock('../services/creditService.js', async (original) => ({
  ...(await original<any>()), releaseBuildReservation: mocks.release,
}));
vi.mock('../agent/sessionManager.js', async (original) => ({
  ...(await original<any>()), persistSession: mocks.persist,
}));
vi.mock('../agent/nativeStream/buildPreparation.js', async (original) => ({
  ...(await original<any>()), ensureScaffoldReady: mocks.scaffold,
  createBuildIdAndShipBaseline: mocks.baseline, emitInitialBuildEvents: vi.fn(),
}));
vi.mock('../agent/nativeStream/modelStreamRunner.js', async (original) => ({
  ...(await original<any>()), runModelStreamWithWatchdogs: mocks.model,
  findProjectWorktreeChanges: vi.fn().mockResolvedValue([]),
}));
vi.mock('../agent/nativeStream/completionHandlers.js', async (original) => ({
  ...(await original<any>()), handleBuildTurnError: mocks.buildError,
}));
vi.mock('../agent/nativeStream/convexProjectMutations.js', async (original) => ({
  ...(await original<any>()), settleProjectStatus: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../agent/routingReceiptStore.js', () => ({ persistFinalRoutingReceiptFailOpen: vi.fn() }));
vi.mock('../lib/buildOutcomes.js', () => ({ recordBuildOutcome: vi.fn() }));
vi.mock('../services/buildNotifier.js', () => ({ notifyBuildTerminal: vi.fn() }));

import { getBuildQueueStats, runBuildTurn, stopBuild } from '../agent/nativeStreamProcessor.js';
import { createCollectingBuildEventSink } from '../agent/buildEventSink.js';

const session = (id: string) => ({ sessionId: id, userId: 'synthetic-user', projectId: id,
  state: 'running', buildQueued: true, buildCompleted: true, buildCount: 1, provider: 'codebase', model: 'd4f' } as any);
beforeEach(() => vi.clearAllMocks());

describe('native pre-model cancellation', () => {
  it('enters an admitted build and settles an early startup error instead of leaving it running', async () => {
    const error = new Error('synthetic scaffold startup failure');
    mocks.access.mockResolvedValueOnce({ halted: false, creditSystemActive: false });
    mocks.scaffold.mockRejectedValueOnce(error);
    const current = { ...session('startup-error'), buildCompleted: false, buildCount: 0 };
    await expect(runBuildTurn('synthetic first build', current, createCollectingBuildEventSink()))
      .resolves.toBeUndefined();
    expect(mocks.scaffold).toHaveBeenCalledOnce();
    expect(mocks.buildError).toHaveBeenCalledWith(expect.objectContaining({ error, session: current }));
    expect(current).toMatchObject({ state: 'idle', buildQueued: false,
      lastBuildOutcome: { status: 'failed', error: error.message } });
    expect(current.currentRun).toBeNull();
    expect(current.pendingBuildController).toBeUndefined();
    expect(getBuildQueueStats()).toMatchObject({ active: 0, pending: 0 });
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it('settles Stop during provider wait without later executing or charging that request', async () => {
    let releaseFirst!: (value: any) => void;
    mocks.access.mockImplementationOnce(() => new Promise((resolve) => { releaseFirst = resolve; }));
    mocks.access.mockImplementation(async ({ session }: any) => {
      session._buildReserved = true;
      return { halted: false, creditSystemActive: true };
    });
    const firstSession = session('first');
    const secondSession = session('second');
    const first = runBuildTurn('first synthetic request', firstSession, createCollectingBuildEventSink());
    await vi.waitFor(() => expect(releaseFirst).toBeTypeOf('function'));
    const sink = createCollectingBuildEventSink();
    const second = runBuildTurn('second synthetic request', secondSession, sink);
    await vi.waitFor(() => expect(getBuildQueueStats().providers.codebase.pending).toBe(1));
    try {
      expect(stopBuild('second', new Map([['second', secondSession]]))).toBe(true);
      await second;
      expect(secondSession).toMatchObject({ state: 'idle', buildQueued: false, buildCompleted: true,
        lastBuildOutcome: { status: 'cancelled' } });
      expect(secondSession.pendingBuildController).toBeUndefined();
      expect(getBuildQueueStats().providers.codebase.pending).toBe(0);
      expect(mocks.release).toHaveBeenCalledWith('synthetic-user', 'second');
      expect(sink.events.some((event: any) => event.type === 'stopped')).toBe(true);
      expect(mocks.model).not.toHaveBeenCalled();
    } finally { releaseFirst({ halted: true }); await first; }
    await vi.waitFor(() => expect(getBuildQueueStats().providers.codebase.active).toBe(0));
    expect(mocks.model).not.toHaveBeenCalled();
    expect(getBuildQueueStats().providers.codebase.pending).toBe(0);
  });

  it('keeps the session owned until an aborted credit gate releases its reservation', async () => {
    let release!: (value: any) => void;
    mocks.access.mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const current = session('access-wait');
    const pending = runBuildTurn('synthetic request', current, createCollectingBuildEventSink());
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    expect(stopBuild(current.sessionId, new Map([[current.sessionId, current]]))).toBe(true);
    expect(current.state).toBe('running');
    current._buildReserved = true;
    release({ halted: false, creditSystemActive: true });
    await pending;
    expect(current.state).toBe('idle');
    expect(mocks.release).toHaveBeenCalledWith('synthetic-user', 'access-wait');
    expect(mocks.model).not.toHaveBeenCalled();
  });
});
