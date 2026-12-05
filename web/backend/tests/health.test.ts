import { describe, it, expect } from 'vitest';
import { appRouter } from '../trpc/routers/index.js';
import type { Context } from '../trpc/context.js';

const createCaller = appRouter.createCaller;

function mockCtx(overrides: Partial<Context> = {}): Context {
  return { userId: null, req: {} as any, res: {} as any, ...overrides };
}

describe('health router', () => {
  it('returns status ok', async () => {
    const caller = createCaller(mockCtx());
    const result = await caller.health.check();
    expect(result.status).toBe('ok');
    expect(result.timestamp).toBeTruthy();
  });
});
