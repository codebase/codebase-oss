import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ convexMutation: vi.fn(), convexQuery: vi.fn() }));

vi.mock('../lib/convexClient.js', () => ({ convexMutation: mocks.convexMutation, convexQuery: mocks.convexQuery }));
vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));
const convexApi = vi.hoisted(() => ({
  internal: { deploy: { updateDeploymentStatus: 'deploy.updateDeploymentStatus', getDeploymentByDeployId: 'deploy.getDeploymentByDeployId' } },
}));
vi.mock('../../convex/_generated/api.js', () => convexApi);
vi.mock('/convex/_generated/api.js', () => convexApi);

import { codebaseDeployView, isInterruptedRow, pollCodebase, updateCodebaseDeployment } from '../services/codebaseDeployStatus.js';

function updates() {
  return mocks.convexMutation.mock.calls.filter(([fn]) => fn === 'deploy.updateDeploymentStatus').map(([, args]) => args);
}

beforeEach(() => {
  mocks.convexMutation.mockReset().mockResolvedValue(null);
  mocks.convexQuery.mockReset();
});

afterEach(() => {
  delete process.env.CODEBASE_PUBLISH_STALE_MS;
});

describe('codebase deploy status', () => {
  const row = (fields: Record<string, unknown>) => ({ deployId: 'cb-p1-1', provider: 'codebase', userId: 'u1', projectId: 'p1', createdAt: Date.now(), ...fields });

  it('reads building, ready with its result detail, and error with code and message', () => {
    expect(codebaseDeployView(row({ status: 'building' }))).toMatchObject({ status: 'building', url: null });
    expect(codebaseDeployView(row({
      status: 'ready', url: 'https://p1.codebase.guru', detail: JSON.stringify({ listing: { name: 'App' }, hostname: 'p1.codebase.guru', secret: 'no' }),
    }))).toEqual({
      deployId: 'cb-p1-1', provider: 'codebase', status: 'ready', url: 'https://p1.codebase.guru', listing: { name: 'App' }, hostname: 'p1.codebase.guru',
    });
    expect(codebaseDeployView(row({ status: 'error', error: 'The production build failed: x', errorCode: 'BUILD_FAILED', detail: '{"buildError":"x"}' })))
      .toMatchObject({ status: 'error', code: 'BUILD_FAILED', message: 'The production build failed: x', error: 'The production build failed: x', buildError: 'x' });
    expect(codebaseDeployView(row({ status: 'error', error: 'old failure' }))).toMatchObject({ code: 'PUBLISH_FAILED', message: 'old failure' });
  });

  it('reads a building row past the stale window as interrupted and persists it', async () => {
    process.env.CODEBASE_PUBLISH_STALE_MS = '1000';
    mocks.convexQuery.mockResolvedValueOnce(row({ status: 'building', createdAt: Date.now() - 5000 }));

    const polled = await pollCodebase({ deployId: 'cb-p1-1' });

    expect(polled).toMatchObject({ status: 'error', code: 'interrupted', message: expect.stringMatching(/stopped before it finished/) });
    await new Promise((r) => setTimeout(r, 0));
    expect(updates()).toEqual([expect.objectContaining({ deployId: 'cb-p1-1', status: 'error', errorCode: 'interrupted', expectStatus: 'building' })]);
  });

  it('only ever calls a stale Codebase row interrupted', () => {
    process.env.CODEBASE_PUBLISH_STALE_MS = '1000';
    const old = Date.now() - 5000;
    expect(isInterruptedRow(row({ status: 'building', createdAt: old }))).toBe(true);
    expect(isInterruptedRow(row({ status: 'ready', createdAt: old }))).toBe(false);
    expect(isInterruptedRow(row({ status: 'building', provider: 'netlify', createdAt: old }))).toBe(false);
    expect(isInterruptedRow(row({ status: 'building' }))).toBe(false);
  });
});

describe('updateCodebaseDeployment', () => {
  it('retries an unguarded update with the basic fields when Convex refuses the new ones', async () => {
    mocks.convexMutation.mockRejectedValueOnce(new Error('ArgumentValidationError'));
    await updateCodebaseDeployment({ deployId: 'd', status: 'ready', url: 'https://x', cdnPrefix: 'sites/p1/d' });
    expect(updates()).toEqual([
      { deployId: 'd', status: 'ready', url: 'https://x', cdnPrefix: 'sites/p1/d' },
      { deployId: 'd', status: 'ready', url: 'https://x' },
    ]);
  });

  it('never drops the guard of a guarded update', async () => {
    mocks.convexMutation.mockRejectedValueOnce(new Error('ArgumentValidationError'));
    await expect(updateCodebaseDeployment({ deployId: 'd', status: 'error', errorCode: 'interrupted', expectStatus: 'building' }))
      .rejects.toThrow('ArgumentValidationError');
    expect(updates()).toHaveLength(1);
  });
});
