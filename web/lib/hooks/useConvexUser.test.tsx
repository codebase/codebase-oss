// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  useMutationMock,
  useQueryMock,
  useSessionMock,
  getOrCreateMock,
} = vi.hoisted(() => ({
  useMutationMock: vi.fn(),
  useQueryMock: vi.fn(),
  useSessionMock: vi.fn(),
  getOrCreateMock: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useMutation: useMutationMock,
  useQuery: useQueryMock,
}));

vi.mock('@/lib/backend', () => ({ getBackendHttpBase: () => 'http://backend.test' }));
vi.mock('@/lib/backendAuth', () => ({ getBackendAuthToken: async () => 'test-token' }));

vi.mock('next-auth/react', () => ({
  useSession: useSessionMock,
}));

vi.mock('@/convex/_generated/api', () => ({
  api: {
    users: {
      getByExternalId: 'users.getByExternalId',
      getOrCreate: 'users.getOrCreate',
    },
  },
}));

import { useConvexUser } from './useConvexUser';

describe('useConvexUser', () => {
  let fetchMock: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    useSessionMock.mockReset();
    useQueryMock.mockReset();
    useMutationMock.mockReset();
    getOrCreateMock.mockReset();

    useMutationMock.mockReturnValue(getOrCreateMock);
    getOrCreateMock.mockResolvedValue('user_123');
    fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
  });

  it('uses session.user.id for provider sessions without email', async () => {
    useSessionMock.mockReturnValue({
      data: {
        user: {
          id: 'provider-user-123',
          name: 'Provider User',
          email: null,
          image: 'https://example.com/provider.png',
        },
      },
      status: 'authenticated',
    });
    useQueryMock.mockReturnValue(null);

    renderHook(() => useConvexUser());

    expect(useQueryMock).toHaveBeenCalledWith('users.getByExternalId', {
      externalId: 'provider-user-123',
    });

    // users.getOrCreate is an internalMutation — the browser must NOT call it
    // directly. The hook provisions through the authed backend route, which
    // derives the externalId from the session instead of trusting client input.
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        'http://backend.test/api/user/ensure',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(getOrCreateMock).not.toHaveBeenCalled();
  });
});
