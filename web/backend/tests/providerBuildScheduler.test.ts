import { afterEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error JavaScript module without types
import {
  createProviderBuildScheduler,
  enrollAfterProviderPreparation,
} from '../agent/providerBuildScheduler.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('provider build scheduler', () => {
  it('cancels a waiting slot immediately, permits retry and never executes the canceled task later', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    const active = deferred();
    const first = scheduler.schedule('d4f', () => active.promise);
    const controller = new AbortController();
    const cancelledTask = vi.fn();
    const waiting = scheduler.schedule('d4f', cancelledTask, { signal: controller.signal });
    await Promise.resolve();
    controller.abort({ code: 'user-cancelled' });
    await expect(waiting).rejects.toMatchObject({ code: 'user-cancelled' });
    expect(scheduler.stats('d4f')).toMatchObject({ active: 1, pending: 0 });
    const retryTask = vi.fn(async () => 'retry-result');
    const retry = scheduler.schedule('d4f', retryTask);
    active.resolve();
    await first;
    await expect(retry).resolves.toBe('retry-result');
    expect(cancelledTask).not.toHaveBeenCalled();
    expect(retryTask).toHaveBeenCalledOnce();
    expect(scheduler.stats('d4f')).toMatchObject({ active: 0, pending: 0 });
  });

  it('does not release an already executing slot until its aborted task unwinds', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    const active = deferred();
    const started = deferred();
    const controller = new AbortController();
    const first = scheduler.schedule('d4f', () => { started.resolve(); return active.promise; }, { signal: controller.signal });
    await started.promise;
    controller.abort({ code: 'user-cancelled' });
    expect(scheduler.stats('d4f').active).toBe(1);
    const nextTask = vi.fn();
    const next = scheduler.schedule('d4f', nextTask);
    await Promise.resolve();
    expect(nextTask).not.toHaveBeenCalled();
    active.resolve();
    await first;
    await next;
    expect(nextTask).toHaveBeenCalledOnce();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('queues work independently for each configured provider', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1, qwen: 2 });
    const first = deferred();
    const second = deferred();
    const qwen = deferred();

    const d4fOne = scheduler.schedule('d4f', () => first.promise);
    const d4fTwo = scheduler.schedule('d4f', () => second.promise);
    const qwenOne = scheduler.schedule('qwen', () => qwen.promise);
    await Promise.resolve();

    expect(scheduler.stats('d4f')).toEqual({ active: 1, pending: 1, limit: 1 });
    expect(scheduler.stats('qwen')).toEqual({ active: 1, pending: 0, limit: 2 });

    first.resolve();
    await d4fOne;
    await Promise.resolve();
    expect(scheduler.stats('d4f')).toEqual({ active: 1, pending: 0, limit: 1 });

    second.resolve();
    qwen.resolve();
    await Promise.all([d4fTwo, qwenOne]);
  });

  it('does not limit providers without a configured cap', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    await expect(scheduler.schedule('external', async () => 42)).resolves.toBe(42);
    expect(scheduler.stats('external')).toEqual({ active: 0, pending: 0, limit: null });
  });

  it('reports truthful queue position and elapsed wait until the task starts', async () => {
    vi.useFakeTimers();
    let clock = 10_000;
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    const first = deferred();
    const second = deferred();
    const waits: Array<Record<string, number>> = [];

    const firstRun = scheduler.schedule('d4f', () => first.promise);
    const secondRun = scheduler.schedule('d4f', () => second.promise, {
      now: () => clock,
      waitUpdateIntervalMs: 1_000,
      onWait: (snapshot: Record<string, number>) => waits.push(snapshot),
    });
    await Promise.resolve();

    expect(waits[0]).toMatchObject({
      waitedMs: 0,
      active: 1,
      pending: 1,
      buildsAhead: 1,
      position: 2,
      queueDepth: 2,
    });

    clock += 1_000;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(waits.at(-1)).toMatchObject({ waitedMs: 1_000, buildsAhead: 1 });

    first.resolve();
    await firstRun;
    await Promise.resolve();
    const countAtStart = waits.length;
    clock += 5_000;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(waits).toHaveLength(countAtStart);

    second.resolve();
    await secondRun;
  });

  it('ignores progress callback failures without failing queued work', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    const first = deferred();
    const firstRun = scheduler.schedule('d4f', () => first.promise);
    const secondRun = scheduler.schedule('d4f', async () => 42, {
      onWait: () => { throw new Error('disconnected client'); },
    });
    await Promise.resolve();
    first.resolve();
    await firstRun;
    await expect(secondRun).resolves.toBe(42);
  });

  it('ignores rejected async progress callbacks without an unhandled rejection', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    const first = deferred();
    const firstRun = scheduler.schedule('d4f', () => first.promise);
    const secondRun = scheduler.schedule('d4f', async () => 42, {
      onWait: async () => { throw new Error('async disconnected client'); },
    });
    await Promise.resolve();
    await Promise.resolve();
    first.resolve();
    await firstRun;
    await expect(secondRun).resolves.toBe(42);
  });

  it('does not claim an exact position until preparation finishes and enrollment occurs', async () => {
    const scheduler = createProviderBuildScheduler({ d4f: 1 });
    const active = deferred();
    const preparation = deferred();
    const events: Array<Record<string, unknown>> = [];
    const activeRun = scheduler.schedule('d4f', () => active.promise);

    const preparingRun = enrollAfterProviderPreparation({
      requiresPreparation: true,
      announcePreparation: () => events.push({
        queueKind: 'preparing',
        message: 'Preparing preview while waiting for model capacity',
      }),
      prepare: () => preparation.promise,
      enroll: () => scheduler.schedule('d4f', async () => 'prepared', {
        onWait: (snapshot: Record<string, number>) => events.push({
          queueKind: 'provider',
          ...snapshot,
        }),
      }),
    });
    await Promise.resolve();

    expect(events).toEqual([{
      queueKind: 'preparing',
      message: 'Preparing preview while waiting for model capacity',
    }]);
    expect(scheduler.stats('d4f')).toEqual({ active: 1, pending: 0, limit: 1 });

    const overtakingEvents: Array<Record<string, number>> = [];
    const overtakingRun = scheduler.schedule('d4f', async () => 'overtook', {
      onWait: (snapshot: Record<string, number>) => overtakingEvents.push(snapshot),
    });
    await Promise.resolve();
    expect(overtakingEvents[0]).toMatchObject({ position: 2, buildsAhead: 1 });

    preparation.resolve({ halted: false });
    await Promise.resolve();
    await Promise.resolve();
    expect(events.at(-1)).toMatchObject({
      queueKind: 'provider',
      position: 3,
      buildsAhead: 2,
    });

    active.resolve();
    await activeRun;
    await expect(overtakingRun).resolves.toBe('overtook');
    await expect(preparingRun).resolves.toBe('prepared');
  });
});
