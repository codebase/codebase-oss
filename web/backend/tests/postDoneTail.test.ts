import { describe, expect, it, vi } from 'vitest';
import {
  abortPostDoneTail,
  awaitPostDoneSummary,
  postDoneTailSettled,
  publishPostDoneSummary,
  startPostDoneTail,
  // @ts-expect-error — plain JS module
} from '../agent/nativeStream/postDoneTail.js';
// @ts-expect-error — plain JS module
import { markBuildStarted } from '../agent/buildRuntimeState.js';

describe('post-done tail', () => {
  it('runs the work with an abort signal and settles', async () => {
    const session = { sessionId: 's' };
    const seen: boolean[] = [];
    await startPostDoneTail(session, async (signal: AbortSignal) => { seen.push(signal.aborted); });
    expect(seen).toEqual([false]);
    await expect(postDoneTailSettled(session)).resolves.toBeUndefined();
  });

  it('is aborted when the next build turn starts', async () => {
    const session: Record<string, unknown> = { sessionId: 's' };
    let signal: AbortSignal | null = null;
    let release: () => void = () => {};
    const tail = startPostDoneTail(session, async (s: AbortSignal) => {
      signal = s;
      await new Promise<void>((resolve) => { release = resolve; });
    });
    expect(signal!.aborted).toBe(false);
    markBuildStarted(session);
    expect(signal!.aborted).toBe(true);
    release();
    await tail;
    expect(abortPostDoneTail(session)).toBe(false);
  });

  it('swallows failures but logs them, and stays quiet after an abort', async () => {
    const log = { warn: vi.fn() };
    const session = { sessionId: 's' };
    await startPostDoneTail(session, async () => { throw new Error('boom'); }, { log });
    expect(log.warn).toHaveBeenCalledWith('post-done tail failed', expect.objectContaining({ error: 'boom' }));

    const aborted = { sessionId: 'a' };
    const tail = startPostDoneTail(aborted, async (signal: AbortSignal) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (signal.aborted) throw new Error('cancelled');
    }, { log });
    abortPostDoneTail(aborted);
    await tail;
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it('hands a headless caller the summary when it arrives in time, else null', async () => {
    const session = { sessionId: 's' };
    startPostDoneTail(session, async (_signal: AbortSignal, entry: unknown) => {
      publishPostDoneSummary(entry, Promise.resolve('Built a shop'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await expect(awaitPostDoneSummary(session)).resolves.toBe('Built a shop');

    const slow = { sessionId: 'slow' };
    startPostDoneTail(slow, async (_signal: AbortSignal, entry: unknown) => {
      publishPostDoneSummary(entry, new Promise((resolve) => setTimeout(() => resolve('late'), 50)));
    });
    await expect(awaitPostDoneSummary(slow, { timeoutMs: 1 })).resolves.toBeNull();
    await expect(awaitPostDoneSummary({ sessionId: 'none' })).resolves.toBeNull();
  });
});
