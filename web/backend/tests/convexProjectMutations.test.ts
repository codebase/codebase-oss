import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConvexMutation } = vi.hoisted(() => ({
  mockConvexMutation: vi.fn(),
}));

vi.mock('../lib/convexClient.js', () => ({
  convexMutation: (...args: unknown[]) => mockConvexMutation(...args),
}));

// convex/projects.ts declares updateStatus as an internalMutation, so callers
// should reach it through `internal` — matching callInternalProjectsMutation.
// The real generated module aliases both names to the same anyApi proxy, so
// this split shape is a convention guard: spelling it `api` in the source fails
// here, while runtime behaviour is unchanged either way.
vi.mock('../../convex/_generated/api.js', () => ({
  api: { projects: {} },
  internal: { projects: { updateStatus: 'projects.updateStatus' } },
}));

import { settleProjectStatus } from '../agent/nativeStream/convexProjectMutations.js';

describe('settleProjectStatus', () => {
  beforeEach(() => {
    mockConvexMutation.mockReset();
    mockConvexMutation.mockResolvedValue(undefined);
  });

  it('settles a signed-in project under its verified owner', async () => {
    const result = await settleProjectStatus(
      { projectId: 'project-1', userId: 'user-1' },
      'ready',
    );

    expect(result).toBe(true);
    expect(mockConvexMutation).toHaveBeenCalledWith('projects.updateStatus', {
      projectId: 'project-1',
      userId: 'user-1',
      status: 'ready',
    });
  });

  it('does not write anonymous project state through the admin client', async () => {
    await expect(
      settleProjectStatus({ projectId: 'project-1', userId: 'anon_123' }, 'failed'),
    ).resolves.toBe(false);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });
});
