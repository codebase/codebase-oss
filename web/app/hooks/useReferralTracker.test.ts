// @vitest-environment jsdom

import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const useSession = vi.fn();

vi.mock('next-auth/react', () => ({ useSession }));

describe('useReferralTracker', () => {
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_AFFILIATE_ENABLED;
    vi.unstubAllGlobals();
    vi.resetModules();
    useSession.mockReset();
  });

  it('does not call disabled referral endpoints for authenticated users', async () => {
    useSession.mockReturnValue({
      data: { user: { id: 'user-1' } },
      status: 'authenticated',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    const { useReferralTracker } = await import('./useReferralTracker');
    renderHook(() => useReferralTracker());

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('checks for a pending referral when the feature is enabled', async () => {
    process.env.NEXT_PUBLIC_AFFILIATE_ENABLED = 'true';
    useSession.mockReturnValue({ data: null, status: 'unauthenticated' });
    const fetchMock = vi.fn().mockResolvedValue({ ok: false });
    vi.stubGlobal('fetch', fetchMock);

    const { useReferralTracker } = await import('./useReferralTracker');
    renderHook(() => useReferralTracker());

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('/api/referrals/me/pending-ref', {
        credentials: 'include',
      });
    });
  });
});
