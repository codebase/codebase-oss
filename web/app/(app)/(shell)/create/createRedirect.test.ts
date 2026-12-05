import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(url); } }));
import CreatePage from './page';

describe('/create compatibility redirect', () => {
  it('opens the canonical workspace', async () => {
    await expect(CreatePage({})).rejects.toThrow('/workspace');
  });

  it('preserves private draft identifiers and repeated handoff parameters', async () => {
    await expect(CreatePage({ searchParams: Promise.resolve({ create: '1', draft: 'draft-id', scaffold: 'scaffold-base', recipe: 'game', tag: ['a', 'b'] }) }))
      .rejects.toThrow('/workspace?create=1&draft=draft-id&scaffold=scaffold-base&recipe=game&tag=a&tag=b');
  });
});
