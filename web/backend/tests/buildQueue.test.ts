import { beforeEach, describe, expect, it, vi } from 'vitest';

const queueCtorArgs: Array<{ name: string; opts: Record<string, any> }> = [];
const queueAddMock = vi.fn();
const queueCountsMock = vi.fn();
const queueJobsMock = vi.fn();
const queueCloseMock = vi.fn();
const workerOnMock = vi.fn();
const workerCloseMock = vi.fn();
const workerPauseMock = vi.fn();
const workerResumeMock = vi.fn();
const queueIsPausedMock = vi.fn();
const queueResumeMock = vi.fn();
let workerProcessor: ((job: any, token?: string) => Promise<any>) | null = null;

class MockDelayedError extends Error {}

vi.mock('bullmq', () => ({
  Queue: class MockQueue {
    [key: string]: any;
    constructor(name: string, opts: Record<string, any>) {
      queueCtorArgs.push({ name, opts });
      this.add = queueAddMock;
      this.getJobCounts = queueCountsMock;
      this.getJobs = queueJobsMock;
      this.close = queueCloseMock;
      this.isPaused = queueIsPausedMock;
      this.resume = queueResumeMock;
    }
  },
  Worker: class MockWorker {
    [key: string]: any;
    constructor(_name: string, processor: (job: any, token?: string) => Promise<any>) {
      workerProcessor = processor;
      this.on = workerOnMock;
      this.close = workerCloseMock;
      this.pause = workerPauseMock;
      this.resume = workerResumeMock;
    }
  },
  DelayedError: MockDelayedError,
}));

vi.mock('../lib/redis.js', () => ({
  getRedisConfig: vi.fn(() => ({ host: '127.0.0.1', port: 6379 })),
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: vi.fn(() => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  })),
}));

describe('buildQueue', () => {
  beforeEach(() => {
    vi.resetModules();
    delete process.env.BUILD_QUEUE_NAME;
    queueCtorArgs.length = 0;
    queueAddMock.mockReset();
    queueCountsMock.mockReset();
    queueJobsMock.mockReset();
    queueCloseMock.mockReset();
    workerOnMock.mockReset();
    workerCloseMock.mockReset();
    workerPauseMock.mockReset().mockResolvedValue(undefined);
    workerResumeMock.mockReset();
    queueIsPausedMock.mockReset().mockResolvedValue(false);
    queueResumeMock.mockReset();
    workerProcessor = null;
    queueCountsMock.mockResolvedValue({ active: 0, waiting: 0, delayed: 0 });
    queueJobsMock.mockResolvedValue([]);
  });

  it('runs each build job once instead of silently retrying hours later', async () => {
    const mod = await import('../lib/buildQueue.js');

    mod.getBuildQueue();

    expect(queueCtorArgs).toHaveLength(1);
    expect(queueCtorArgs[0].name).toBe('builds');
    expect(queueCtorArgs[0].opts.defaultJobOptions.attempts).toBe(1);
    expect(queueCtorArgs[0].opts.defaultJobOptions.backoff).toBeUndefined();
  });

  it('pauses the worker while a deploy drains and resumes afterwards', async () => {
    const drain = await import('../agent/buildDrainState.js');
    const mod = await import('../lib/buildQueue.js');
    drain.endBuildDrain();
    mod.registerBuildProcessor(async () => ({ success: true }));

    drain.beginBuildDrain();
    expect(workerPauseMock).toHaveBeenCalledWith(true);
    drain.endBuildDrain();
    expect(workerResumeMock).toHaveBeenCalledTimes(1);
    await mod.closeBuildQueue();
  });

  it('re-queues a job that raced the drain instead of failing it', async () => {
    const drain = await import('../agent/buildDrainState.js');
    const mod = await import('../lib/buildQueue.js');
    mod.registerBuildProcessor(async () => { throw new drain.BuildDrainingError(); });
    const job = { id: 'j1', data: { sessionId: 's1', prompt: 'p' }, attemptsMade: 0, moveToDelayed: vi.fn() };

    const before = Date.now();
    await expect(workerProcessor!(job, 'tok')).rejects.toBeInstanceOf(MockDelayedError);
    expect(job.moveToDelayed).toHaveBeenCalledWith(expect.any(Number), 'tok');
    const at = job.moveToDelayed.mock.calls[0][0];
    expect(at - before).toBeLessThanOrEqual(mod.BUILD_DRAIN_REQUEUE_DELAY_MS + 1_000);
    await mod.closeBuildQueue();
  });

  it('removes waiting jobs only for the stopped session', async () => {
    const mod = await import('../lib/buildQueue.js');
    const own = { id: 'waiting', data: { sessionId: 'stopped' }, remove: vi.fn().mockResolvedValue(undefined) };
    const other = { id: 'other', data: { sessionId: 'other' }, remove: vi.fn() };
    queueJobsMock.mockResolvedValue([own, other]);
    await expect(mod.cancelBuildJobs('stopped')).resolves.toEqual({ removed: 1, active: false });
    expect(own.remove).toHaveBeenCalledOnce();
    expect(other.remove).not.toHaveBeenCalled();
  });

  it('signals a worker that won the waiting-job removal race', async () => {
    const mod = await import('../lib/buildQueue.js');
    let signal!: AbortSignal;
    let release!: () => void;
    mod.registerBuildProcessor(async (_job, options) => {
      signal = options.signal;
      await new Promise<void>((resolve) => { release = resolve; });
      return { success: false, status: 'cancelled' };
    });
    const job = { id: 'active', data: { sessionId: 'stopped', prompt: 'p' },
      remove: vi.fn().mockRejectedValue(new Error('job is locked')) };
    const running = workerProcessor!(job);
    queueJobsMock.mockResolvedValue([job]);
    await expect(mod.cancelBuildJobs('stopped')).resolves.toEqual({ removed: 0, active: true });
    expect(signal.aborted).toBe(true);
    expect(signal.reason).toMatchObject({ code: 'user-cancelled' });
    release();
    await running;
    await mod.closeBuildQueue();
  });

  it('does not pretend a locked job stopped when its worker cannot be signalled', async () => {
    const mod = await import('../lib/buildQueue.js');
    queueJobsMock.mockResolvedValue([{ id: 'remote-active', data: { sessionId: 'stopped' },
      remove: vi.fn().mockRejectedValue(new Error('job is locked')) }]);
    await expect(mod.cancelBuildJobs('stopped')).rejects.toThrow('job is locked');
  });

  it('keeps builds that were waiting at startup and unpauses a paused queue', async () => {
    const mod = await import('../lib/buildQueue.js');
    queueIsPausedMock.mockResolvedValue(true);
    queueCountsMock.mockResolvedValue({ waiting: 4, delayed: 1 });
    const remove = vi.fn();
    queueJobsMock.mockResolvedValue([{ remove }]);

    await expect(mod.resumeWaitingBuilds()).resolves.toEqual({ waiting: 4, delayed: 1, resumedQueue: true });
    expect(queueResumeMock).toHaveBeenCalledTimes(1);
    expect(remove).not.toHaveBeenCalled();
  });

  it('isolates build jobs when an instance-specific queue is configured', async () => {
    process.env.BUILD_QUEUE_NAME = 'builds-app02';
    const mod = await import('../lib/buildQueue.js');

    mod.getBuildQueue();

    expect(queueCtorArgs).toHaveLength(1);
    expect(queueCtorArgs[0].name).toBe('builds-app02');
  });

  it('enqueues build jobs with user context for delayed retries', async () => {
    queueAddMock.mockResolvedValue({ id: 'job-1' });
    queueCountsMock
      .mockResolvedValueOnce({ active: 0, waiting: 0, delayed: 0 })
      .mockResolvedValueOnce({ active: 1, waiting: 2 });

    const mod = await import('../lib/buildQueue.js');
    const job = await mod.enqueueBuild('session-123', 'build this app', {
      userId: 'user-456',
      trafficClass: 'organic',
    });

    expect(job).toEqual({ id: 'job-1' });
    expect(queueAddMock).toHaveBeenCalledWith(
      'build',
      {
        sessionId: 'session-123',
        prompt: 'build this app',
        userId: 'user-456',
        trafficClass: 'organic',
      },
      expect.objectContaining({
        jobId: expect.stringMatching(/^build-session-123-/),
      }),
    );
  });

  it('suppresses an identical build re-fire right after completion (loop breaker)', async () => {
    queueAddMock.mockResolvedValue({ id: 'job-1' });
    queueCountsMock.mockResolvedValue({ active: 0, waiting: 0, delayed: 0 });

    const mod = await import('../lib/buildQueue.js');
    // A build for this session just finished with this exact prompt.
    mod.recordBuildCompletion('sess-loop', 'Build the space shooter per the approved plan');

    // The buggy client re-fires the identical build → suppressed, not enqueued.
    await expect(mod.enqueueBuild('sess-loop', 'Build the space shooter per the approved plan', { userId: 'u1' }))
      .rejects.toMatchObject({ code: 'recent_build_completed', retryAfterSeconds: 30 });
    expect(queueAddMock).not.toHaveBeenCalled();

    // A genuinely different follow-up is NOT suppressed.
    const fresh = await mod.enqueueBuild('sess-loop', 'Add a high-score leaderboard', { userId: 'u1' });
    expect(fresh).toEqual({ id: 'job-1' });
    expect(queueAddMock).toHaveBeenCalledTimes(1);
  });

  it.each(['cancelled', 'failed', 'rejected'])('allows an immediate retry after a %s build', async (status) => {
    queueAddMock.mockResolvedValue({ id: 'retry-job' });
    const mod = await import('../lib/buildQueue.js');
    mod.registerBuildProcessor(async () => ({ success: false, status }));
    await workerProcessor!({ id: 'old-job', data: { sessionId: 's-retry', prompt: 'Make the paddle slower' } });

    await expect(mod.enqueueBuild('s-retry', 'Make the paddle slower')).resolves.toEqual({ id: 'retry-job' });
    await mod.closeBuildQueue();
  });

  it('retains replay protection after a successfully delivered build', async () => {
    const mod = await import('../lib/buildQueue.js');
    mod.registerBuildProcessor(async () => ({ success: true, status: 'completed' }));
    await workerProcessor!({ id: 'done-job', data: { sessionId: 's-done', prompt: 'Build a task list' } });

    await expect(mod.enqueueBuild('s-done', 'Build a task list'))
      .rejects.toMatchObject({ code: 'recent_build_completed' });
    expect(queueAddMock).not.toHaveBeenCalled();
    await mod.closeBuildQueue();
  });

  it('does not suppress a new request that shares a long prefix', async () => {
    queueAddMock.mockResolvedValue({ id: 'new-job' });
    const mod = await import('../lib/buildQueue.js');
    const prefix = 'A'.repeat(600);
    mod.recordBuildCompletion('s-long', `${prefix} make it blue`);
    await expect(mod.enqueueBuild('s-long', `${prefix} make it green`)).resolves.toEqual({ id: 'new-job' });
  });

  it('rejects admission when the global waiting queue is saturated', async () => {
    queueCountsMock.mockResolvedValue({ active: 5, waiting: 100, delayed: 0 });

    const mod = await import('../lib/buildQueue.js');
    await expect(mod.enqueueBuild('session-123', 'build this app', { userId: 'user-456' }))
      .rejects.toMatchObject({
        name: 'BuildQueueAdmissionError',
        code: 'queue_saturated',
        statusCode: 429,
      });
    expect(queueAddMock).not.toHaveBeenCalled();
  });

  it('rejects admission when a user already has an active build', async () => {
    queueJobsMock.mockResolvedValue([
      { data: { userId: 'user-456' }, getState: vi.fn(async () => 'active') },
    ]);

    const mod = await import('../lib/buildQueue.js');
    await expect(mod.enqueueBuild('session-123', 'build this app', { userId: 'user-456' }))
      .rejects.toMatchObject({
        code: 'user_active_limit',
        retryAfterSeconds: 120,
      });
    expect(queueAddMock).not.toHaveBeenCalled();
  });

  it('rejects admission when a user has too many queued builds', async () => {
    queueJobsMock.mockResolvedValue([
      { data: { userId: 'user-456' }, getState: vi.fn(async () => 'waiting') },
      { data: { userId: 'user-456' }, getState: vi.fn(async () => 'waiting') },
      { data: { userId: 'user-456' }, getState: vi.fn(async () => 'delayed') },
      { data: { userId: 'other-user' }, getState: vi.fn(async () => 'waiting') },
    ]);

    const mod = await import('../lib/buildQueue.js');
    await expect(mod.enqueueBuild('session-123', 'build this app', { userId: 'user-456' }))
      .rejects.toMatchObject({
        code: 'user_queue_limit',
      });
    expect(queueAddMock).not.toHaveBeenCalled();
  });

  it('summarizes queued build position and wait estimate for clients', async () => {
    const mod = await import('../lib/buildQueue.js');

    expect(mod.summarizeBuildQueueStatus({ active: 5, waiting: 3 })).toMatchObject({
      position: 3,
      buildsAhead: 2,
      queueDepth: 3,
      estimatedWaitSeconds: 240,
      message: "You're in line — position 3 of 3, about 4 min to start.",
    });
  });

  it('reports a waiting job by its real place in line, and null once it left the waiting list', async () => {
    const mod = await import('../lib/buildQueue.js');
    queueJobsMock.mockResolvedValue([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
    queueCountsMock.mockResolvedValue({ active: 5, waiting: 3 });

    await expect(mod.getQueuedBuildPosition('b')).resolves.toMatchObject({
      position: 2,
      queueDepth: 3,
      queued: true,
      message: expect.stringMatching(/^You're in line — position 2 of 3/),
    });
    expect(queueJobsMock).toHaveBeenCalledWith(['waiting'], 0, expect.any(Number), true);
    await expect(mod.getQueuedBuildPosition('gone')).resolves.toBeNull();
  });

  it('reports immediate start instead of inventing a queue wait when capacity is free', async () => {
    const mod = await import('../lib/buildQueue.js');

    expect(mod.summarizeBuildQueueStatus({ active: 0, waiting: 1 })).toMatchObject({
      position: 1,
      buildsAhead: 0,
      estimatedWaitSeconds: 0,
      queued: false,
      message: 'Build starting...',
    });
  });

  it('alerts on recent failures without treating retained history as current', async () => {
    const now = Date.now();
    queueCountsMock.mockResolvedValue({ active: 0, waiting: 0, delayed: 0, completed: 10, failed: 20 });
    queueJobsMock.mockResolvedValue([
      { finishedOn: now - 1_000 },
      { finishedOn: now - 60 * 60 * 1000 },
    ]);
    const mod = await import('../lib/buildQueue.js');

    await expect(mod.getBuildQueueStats()).resolves.toMatchObject({
      failed: 1,
      failedRetained: 20,
      failureWindowMs: mod.BUILD_FAILURE_ALERT_WINDOW_MS,
    });
  });

  it('evaluates queue saturation alerts for wait, active builds, worker errors, and smoke failures', async () => {
    const mod = await import('../lib/buildQueue.js');

    const result = mod.evaluateBuildQueueAlerts({
      active: 5,
      waiting: 3,
      failed: 7,
      workerErrors: 1,
      failedSmokeTests: 1,
    }, {
      maxConcurrent: 5,
      thresholds: {
        waitSeconds: 120,
        activeRatio: 1,
        failedJobs: 5,
        workerErrors: 1,
        smokeFailures: 1,
      },
    });

    expect(result.status).toBe('down');
    expect(result.alerts.map((alert: any) => alert.code)).toEqual([
      'queue_wait_saturated',
      'active_builds_saturated',
      'build_failures_elevated',
      'worker_errors_elevated',
      'build_smoke_failures',
    ]);
    expect(result.alerts.map((alert: any) => alert.playbook)).toContain('scale-up-build-workers');
    expect(result.alerts.map((alert: any) => alert.playbook)).toContain('build-incident-triage');
    expect(result.alerts.map((alert: any) => alert.playbook)).toContain('release-gate-rollback');
  });

  it('returns degraded health when queue pressure crosses warning thresholds', async () => {
    const mod = await import('../lib/buildQueue.js');

    await expect(mod.checkBuildQueueHealth({
      maxConcurrent: 5,
      thresholds: {
        waitSeconds: 120,
        activeRatio: 1,
        failedJobs: 5,
        workerErrors: 1,
        smokeFailures: 1,
      },
      statsFn: async () => ({ active: 5, waiting: 0, failed: 0, workerErrors: 0, failedSmokeTests: 0 }),
    })).resolves.toMatchObject({
      status: 'degraded',
      alerts: [{ code: 'active_builds_saturated' }],
    });
  });
});

describe('build queue alert counters decay', () => {
  it('counts worker errors only inside the failure window, so a past blip stops degrading health', async () => {
    const mod = await import('../lib/buildQueue.js');
    const { recordBuildWorkerError, resetBuildQueueAlertCounters, recordBuildSmokeTestResult, getBuildQueueStats, BUILD_FAILURE_ALERT_WINDOW_MS } = mod as any;
    resetBuildQueueAlertCounters();
    const blip = Date.now() - BUILD_FAILURE_ALERT_WINDOW_MS - 60_000; // a minute before the window
    for (let i = 0; i < 9; i += 1) recordBuildWorkerError(blip + i * 1000);
    recordBuildSmokeTestResult({ ok: false }, blip);
    queueCountsMock.mockResolvedValue({ active: 0, waiting: 0, delayed: 0, failed: 0 });
    queueJobsMock.mockResolvedValue([]);
    const stats = await getBuildQueueStats();
    expect(stats.workerErrors).toBe(0);
    expect(stats.failedSmokeTests).toBe(0);

    expect(recordBuildWorkerError()).toBe(1);
    expect((await getBuildQueueStats()).workerErrors).toBe(1);
    resetBuildQueueAlertCounters();
  });
});
