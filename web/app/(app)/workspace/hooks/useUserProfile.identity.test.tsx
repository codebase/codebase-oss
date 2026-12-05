// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: { status: 'loading', data: null as null | { user: { id: string; name: string; email: string } } },
}));
vi.mock('next-auth/react', () => ({ useSession: () => mocks.session }));
vi.mock('@/lib/hooks/useConvex', () => ({ useConvexBalance: () => undefined }));
vi.mock('@/lib/trpc', () => ({ trpc: { credits: { balance: { useQuery: () => ({ data: undefined }) } } } }));
vi.mock('../utils', () => ({
  getOrCreateAnonId: () => 'anon_12345678',
  isAnonymousUser: (id: string) => id.startsWith('anon_'),
}));

import { useUserProfile } from './useUserProfile';

describe('workspace identity readiness', () => {
  beforeEach(() => { mocks.session = { status: 'loading', data: null }; });

  it('never marks the initial anonymous placeholder ready for a signed-in user', () => {
    const renders: { userId: string; identityReady: boolean }[] = [];
    const view = renderHook(() => { const profile = useUserProfile(); renders.push(profile); return profile; });
    expect(view.result.current.identityReady).toBe(false);
    mocks.session = { status: 'authenticated', data: { user: { id: 'user@example.com', email: 'user@example.com', name: 'User' } } };
    view.rerender();
    expect(view.result.current.userId).toBe('user@example.com');
    expect(view.result.current.identityReady).toBe(true);
    expect(renders.filter((p) => p.userId.startsWith('anon_')).every((p) => !p.identityReady)).toBe(true);
  });

  it('allows anonymous creation only after auth resolves as signed out', () => {
    const view = renderHook(() => useUserProfile());
    mocks.session = { status: 'unauthenticated', data: null };
    view.rerender();
    expect(view.result.current.identityReady).toBe(true);
    expect(view.result.current.userId).toBe('anon_12345678');
  });
});
