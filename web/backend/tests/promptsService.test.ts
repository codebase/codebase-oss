import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

// The service resolves this via a computed join(['..','..','convex','_generated','api.js'])
// which Vitest's SSR transform cannot resolve relative to the service file — it falls back
// to a root-anchored path (/convex/...). Mock at that resolved path so requireApi() succeeds.
vi.mock('/convex/_generated/api.js', () => ({
  api: {
    prompts: {
      listSharedByTagPaginated: 'prompts.listSharedByTagPaginated',
      listSharedPaginated: 'prompts.listSharedPaginated',
      listSharedSample: 'prompts.listSharedSample',
      listSharedStats: 'prompts.listSharedStats',
      listSharedTags: 'prompts.listSharedTags',
      listTags: 'prompts.listTags',
      remove: 'prompts.remove',
      searchShared: 'prompts.searchShared',
      toggleFavorite: 'prompts.toggleFavorite',
      update: 'prompts.update',
    },
  },
  // Owner-scoped reads/writes live on the internal namespace.
  internal: {
    prompts: {
      create: 'internal.prompts.create',
      incrementEditCount: 'internal.prompts.incrementEditCount',
      incrementUsage: 'internal.prompts.incrementUsage',
      listByUser: 'internal.prompts.listByUser',
      saveToLibrary: 'internal.prompts.saveToLibrary',
    },
  },
}));

vi.mock('../lib/logger.js', () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

import {
  createPrompt,
  getStats,
  listSharedPrompts,
  listSharedSample,
  listUserPrompts,
} from '../services/promptsService.js';

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
});

function promptRow(overrides: Record<string, unknown> = {}) {
  return {
    _id: 'prompt-1',
    userId: 'system',
    title: 'Landing page',
    content: 'Build a landing page',
    description: 'Marketing site',
    visibility: 'public',
    usageCount: 4,
    editCount: 1,
    isFavorited: false,
    createdAt: 1,
    updatedAt: 2,
    tags: ['marketing'],
    ...overrides,
  };
}

describe('promptsService.getStats', () => {
  it('returns maintained shared stats from Convex', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      totalPrompts: 124872,
      counts: [
        { tag: 'marketing', count: 14595 },
        { tag: 'crypto', count: 14213 },
      ],
      computedAt: 1700,
    });

    const stats = await getStats({ scope: 'system' });

    expect(mockConvexQuery).toHaveBeenCalledWith('prompts.listSharedStats', {});
    expect(stats).toEqual({
      totalPrompts: 124872,
      counts: [
        { tag: 'marketing', count: 14595 },
        { tag: 'crypto', count: 14213 },
      ],
      computedAt: 1700,
      scope: 'system',
      live: true,
    });
  });

  it('falls back to shared tags when stats have not been computed', async () => {
    mockConvexQuery
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(['analytics', 'marketing']);

    const stats = await getStats({ scope: 'system' });

    expect(mockConvexQuery).toHaveBeenNthCalledWith(2, 'prompts.listSharedTags', {});
    expect(stats).toMatchObject({
      totalPrompts: 0,
      counts: [
        { tag: 'analytics', count: 0 },
        { tag: 'marketing', count: 0 },
      ],
      live: false,
      scope: 'system',
    });
    expect(stats.computedAt).toBeGreaterThan(0);
  });
});

describe('promptsService.listSharedPrompts', () => {
  it('uses the Convex search query when a text query is provided', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      page: [promptRow({ _id: 'prompt-10' })],
      isDone: true,
      continueCursor: null,
    });

    const result = await listSharedPrompts({ query: 'landing', tag: 'marketing', limit: 10 });

    expect(mockConvexQuery).toHaveBeenCalledWith('prompts.searchShared', {
      query: 'landing',
      tag: 'marketing',
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(result.page[0]).toMatchObject({
      id: 'prompt-10',
      clientPromptId: 'prompt-10',
      title: 'Landing page',
      tags: ['marketing'],
    });
    expect(result.isDone).toBe(true);
  });

  it('uses the indexed tag query when only a tag is provided', async () => {
    mockConvexQuery.mockResolvedValueOnce({
      page: [promptRow({ _id: 'prompt-analytics', tags: ['analytics'] })],
      isDone: false,
      continueCursor: 'next-cursor',
    });

    const result = await listSharedPrompts({ tag: 'analytics', limit: 5, cursor: 'cursor-1' });

    expect(mockConvexQuery).toHaveBeenCalledWith('prompts.listSharedByTagPaginated', {
      tag: 'analytics',
      paginationOpts: { numItems: 5, cursor: 'cursor-1' },
    });
    expect(result.continueCursor).toBe('next-cursor');
    expect(result.page[0].clientPromptId).toBe('prompt-analytics');
  });

  it('clamps the shared prompt page size to [1, 200]', async () => {
    mockConvexQuery.mockResolvedValue({ page: [], isDone: true, continueCursor: null });

    await listSharedPrompts({ limit: 9999 });
    expect(mockConvexQuery.mock.calls[0][1].paginationOpts.numItems).toBe(200);

    await listSharedPrompts({ limit: -5 });
    expect(mockConvexQuery.mock.calls[1][1].paginationOpts.numItems).toBe(1);
  });
});

describe('promptsService.listSharedSample', () => {
  it('truncates content at 500 chars and exposes _id as the sample id', async () => {
    const longContent = 'x'.repeat(800);
    mockConvexQuery.mockResolvedValueOnce([
      { _id: 'p-1', title: 'short', content: 'short content' },
      { _id: 'p-2', title: 'long', content: longContent },
    ]);

    const sample = await listSharedSample({ count: 2 });

    expect(mockConvexQuery).toHaveBeenCalledWith('prompts.listSharedSample', { count: 2 });
    expect(sample[0]).toEqual({ _id: 'p-1', title: 'short', content: 'short content' });
    expect(sample[1]._id).toBe('p-2');
    expect(sample[1].content).toHaveLength(500);
  });

  it('clamps sample count to [1, 50]', async () => {
    mockConvexQuery.mockResolvedValue([]);

    await listSharedSample({ count: 9999 });
    expect(mockConvexQuery.mock.calls[0][1].count).toBe(50);

    await listSharedSample({ count: -5 });
    expect(mockConvexQuery.mock.calls[1][1].count).toBe(1);
  });
});

describe('promptsService.listUserPrompts', () => {
  it('lists a user library and applies local tag filtering', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      promptRow({ _id: 'p-dev', userId: 'u-1', tags: ['dev'] }),
      promptRow({ _id: 'p-design', userId: 'u-1', tags: ['design'] }),
    ]);

    const prompts = await listUserPrompts({ userId: 'u-1', tag: 'dev', limit: 999 });

    expect(mockConvexQuery).toHaveBeenCalledWith('internal.prompts.listByUser', {
      userId: 'u-1',
      limit: 500,
    });
    expect(prompts.map((p) => p.clientPromptId)).toEqual(['p-dev']);
  });

  it('rejects empty userId with a 400-shaped error', async () => {
    await expect(listUserPrompts({ userId: '' })).rejects.toMatchObject({
      status: 400,
      code: 'BAD_INPUT',
    });
  });
});

describe('promptsService.createPrompt', () => {
  it('creates a Convex prompt and returns the Convex id as clientPromptId', async () => {
    mockConvexMutation.mockResolvedValueOnce('new-prompt-id');

    const result = await createPrompt({
      userId: 'u-1',
      title: 'Saved prompt',
      content: 'Build it',
      description: 'Useful prompt',
      tags: ['dev'],
      visibility: 'public',
    });

    expect(mockConvexMutation).toHaveBeenCalledWith('internal.prompts.create', {
      userId: 'u-1',
      title: 'Saved prompt',
      content: 'Build it',
      description: 'Useful prompt',
      tags: ['dev'],
      visibility: 'public',
    });
    expect(result).toEqual({ clientPromptId: 'new-prompt-id' });
  });

  it('defaults create visibility to private and omits absent description', async () => {
    mockConvexMutation.mockResolvedValueOnce('private-id');

    await createPrompt({
      userId: 'u-1',
      title: 'Saved prompt',
      content: 'Build it',
      tags: [],
      visibility: 'team',
    });

    expect(mockConvexMutation.mock.calls[0][1]).toEqual({
      userId: 'u-1',
      title: 'Saved prompt',
      content: 'Build it',
      description: undefined,
      tags: [],
      visibility: 'private',
    });
  });
});
