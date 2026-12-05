import { describe, it, expect } from 'vitest';
import { appRouter } from '../trpc/routers/index.js';
import type { Context } from '../trpc/context.js';

const createCaller = appRouter.createCaller;

function mockCtx(): Context {
  return { userId: null, req: {} as any, res: {} as any };
}

describe('models router', () => {
  it('lists models with defaults', async () => {
    const caller = createCaller(mockCtx());
    const result = await caller.models.list({ all: true });
    expect(result.models).toBeDefined();
    expect(Array.isArray(result.models)).toBe(true);
    expect(result.groupedModels).toBeDefined();
    expect(result.defaultModel).toBeDefined();
  });

  it('lists providers', async () => {
    const caller = createCaller(mockCtx());
    const result = await caller.models.providers();
    expect(result.providers).toBeDefined();
    expect(Array.isArray(result.providers)).toBe(true);
  });
});
