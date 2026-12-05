import { describe, expect, it, vi } from 'vitest';

import { serverSideValidateWithRetry } from '../agent/buildRepairLoop.js';

describe('serverSideValidateWithRetry', () => {
  it('retries a thrown platform check once', async () => {
    const run = vi.fn()
      .mockRejectedValueOnce(new Error('fetch failed'))
      .mockResolvedValueOnce({ errors: [] });
    await expect(serverSideValidateWithRetry(run, { retryDelayMs: 0 })).resolves.toEqual({
      ssv: { errors: [] },
      platformError: null,
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('reports a persistent platform failure without inventing app errors', async () => {
    const run = vi.fn().mockRejectedValue(new Error('preview router unreachable'));
    await expect(serverSideValidateWithRetry(run, { retryDelayMs: 0 })).resolves.toEqual({
      ssv: null,
      platformError: 'preview router unreachable',
    });
    expect(run).toHaveBeenCalledTimes(2);
  });
});
