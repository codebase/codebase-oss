import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dynamic, GET } from './route';

vi.mock('@/lib/skills/loader', () => ({
  loadSkills: vi.fn(),
}));

vi.mock('@/app/(app)/workspace/suggestionPool', () => ({
  SUGGESTION_POOL: ['fallback one', 'fallback two', 'fallback three'],
}));

const { loadSkills } = vi.mocked(await import('@/lib/skills/loader'));

describe('/api/glue/starter-prompts', () => {
  beforeEach(() => {
    loadSkills.mockReset();
  });

  it('stays dynamic because count and scaffold are query-sensitive', () => {
    expect(dynamic).toBe('force-dynamic');
  });

  it('returns starter prompts from matching skills', async () => {
    loadSkills.mockReturnValue([
      {
        slug: 'react',
        name: 'React',
        description: 'React apps',
        surface: 'starter',
        scaffolds: ['react'],
        starterPrompts: ['react prompt'],
        body: '',
        raw: '',
        path: '',
      },
      {
        slug: 'other',
        name: 'Other',
        description: 'Other apps',
        surface: 'starter',
        scaffolds: ['vue'],
        starterPrompts: ['vue prompt'],
        body: '',
        raw: '',
        path: '',
      },
    ]);

    const response = await GET(new Request('http://test.local/api/glue/starter-prompts?count=2&scaffold=react'));
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ prompts: ['react prompt'], count: 1 });
  });

  it('falls back to the static suggestion pool when skills have no prompts', async () => {
    loadSkills.mockReturnValue([]);

    const response = await GET(new Request('http://test.local/api/glue/starter-prompts?count=2'));
    const body = await response.json();

    // The route shuffles the pool so the row varies between loads. Assert the
    // contract — `count` distinct prompts, every one drawn from the pool —
    // rather than one of the orderings, which passed only 1 run in 6.
    expect(body.count).toBe(2);
    expect(body.prompts).toHaveLength(2);
    expect(new Set(body.prompts).size).toBe(2);
    for (const prompt of body.prompts) {
      expect(['fallback one', 'fallback two', 'fallback three']).toContain(prompt);
    }
  });
});
