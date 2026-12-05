import { describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { createPreviewSlotPool, parseMemoryLimit, resolveMaxConcurrentPreviews } from '../lib/previewSlots.js';

describe('resolveMaxConcurrentPreviews', () => {
  it('defaults to 8 container previews at the default 2g limit', () => {
    expect(resolveMaxConcurrentPreviews({})).toBe(8);
    expect(resolveMaxConcurrentPreviews({ SANDBOX_PREVIEW_MEMORY_LIMIT: '2g' })).toBe(8);
  });

  it('raises the default when the per-preview memory limit is lowered', () => {
    expect(resolveMaxConcurrentPreviews({ SANDBOX_PREVIEW_MEMORY_LIMIT: '1g' })).toBe(16);
    expect(resolveMaxConcurrentPreviews({ SANDBOX_PREVIEW_MEMORY_LIMIT: '1536m' })).toBe(10);
  });

  it('honours an explicit MAX_CONCURRENT_PREVIEWS', () => {
    expect(resolveMaxConcurrentPreviews({ MAX_CONCURRENT_PREVIEWS: 3, SANDBOX_PREVIEW_MEMORY_LIMIT: '1g' })).toBe(3);
  });

  it('parses docker memory strings', () => {
    expect(parseMemoryLimit('2g')).toBe(2 * 1024 ** 3);
    expect(parseMemoryLimit('512M')).toBe(512 * 1024 ** 2);
    expect(parseMemoryLimit('nonsense')).toBeNull();
  });
});

describe('createPreviewSlotPool', () => {
  function makePool(opts: Record<string, unknown> = {}) {
    let t = 0;
    const start = Date.now();
    const releases = new Map<string, () => void>();
    const evict = vi.fn(async (id: string) => { releases.get(id)?.(); });
    const pool = createPreviewSlotPool({
      max: 2, acquireTimeoutMs: 50, minIdleMs: 1_000, retryIntervalMs: 5,
      evict, now: () => t + (Date.now() - start), ...opts,
    });
    const take = async (id: string) => {
      const release = await pool.acquire(id);
      releases.set(id, release);
      return release;
    };
    return { pool, evict, take, advance: (ms: number) => { t += ms; } };
  }

  it('evicts the least-recently-used idle preview instead of waiting', async () => {
    const { pool, evict, take, advance } = makePool();
    await take('a');
    pool.markReady('a');
    advance(10);
    await take('b');
    pool.markReady('b');
    advance(5_000);
    pool.touch('b');
    advance(2_000);

    await take('c');

    expect(evict).toHaveBeenCalledTimes(1);
    expect(evict).toHaveBeenCalledWith('a');
    expect(pool.active).toBe(2);
  });

  it('never evicts a preview that is still booting or was just used', async () => {
    const { pool, evict, take } = makePool();
    await take('a');           // still starting, not ready
    await take('b');
    pool.markReady('b');       // ready but touched just now

    await expect(pool.acquire('c')).rejects.toThrow(/Preview capacity reached/);
    expect(evict).not.toHaveBeenCalled();
  });

  it('hands a freed slot to a waiter', async () => {
    const { pool, take } = makePool({ acquireTimeoutMs: 5_000 });
    const releaseA = await take('a');
    await take('b');
    const waiting = pool.acquire('c');
    releaseA();
    await expect(waiting).resolves.toBeTypeOf('function');
    expect(pool.active).toBe(2);
  });

  it('release is idempotent and does not free a newer grant for the same project', async () => {
    const { pool } = makePool();
    const first = await pool.acquire('a');
    first();
    await pool.acquire('a');
    first();
    expect(pool.active).toBe(1);
  });
});
