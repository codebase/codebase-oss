import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

// The service loads the Convex API via a computed dynamic import:
//   import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))
// Vite resolves this computed string as a server-root URL, not a filesystem
// path — so from services/ in a root of web/backend/, the two "../.." hops
// land at /convex/_generated/api.js in Vite's URL space.  vi.mock must use
// that same server-relative key to intercept the lazy-load in the unit gate.
vi.mock('/convex/_generated/api.js', () => ({
  api: {
    users: {
      getByExternalId: 'users.getByExternalId',
      getOrCreate: 'users.getOrCreate',
    },
    referrals: {
      // kept for completeness; source actually reads these via internal.*
      validateCode: 'referrals.validateCode',
      getPublicConfig: 'referrals.getPublicConfig',
    },
  },
  internal: {
    users: {
      getByExternalIdInternal: 'internal.users.getByExternalIdInternal',
    },
    referrals: {
      // source's getMyStats() uses internal.referrals.getMyStats
      getMyStats: 'referrals.getMyStats',
      getMyEvents: 'referrals.getMyEvents',
      getMyRewards: 'referrals.getMyRewards',
      getMyGraph: 'referrals.getMyGraph',
      generateCode: 'referrals.generateCode',
      trackClick: 'referrals.trackClick',
    },
  },
}));

import { generateCode, getMyStats } from '../services/referralService.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('referralService user identity resolution', () => {
  it('resolves an external user id to a Convex users document before fetching stats', async () => {
    mockConvexQuery
      .mockResolvedValueOnce({ _id: 'users:abc123' })
      .mockResolvedValueOnce({ code: 'alpha', clicks: 3 });

    const result = await getMyStats('member@example.com');

    expect(result).toEqual({ code: 'alpha', clicks: 3 });
    expect(mockConvexQuery).toHaveBeenNthCalledWith(1, 'internal.users.getByExternalIdInternal', {
      externalId: 'member@example.com',
    });
    // source uses internal.referrals.getMyStats (value 'referrals.getMyStats')
    expect(mockConvexQuery).toHaveBeenNthCalledWith(2, 'referrals.getMyStats', {
      userId: 'users:abc123',
    });
  });

  it('resolves an external user id to a Convex users document before generating a code', async () => {
    mockConvexQuery.mockResolvedValueOnce({ _id: 'users:abc123' });
    mockConvexMutation.mockResolvedValueOnce({ code: 'launch-partner' });

    const result = await generateCode('member@example.com', 'launch-partner');

    expect(result).toEqual({ code: 'launch-partner' });
    expect(mockConvexQuery).toHaveBeenCalledWith('internal.users.getByExternalIdInternal', {
      externalId: 'member@example.com',
    });
    // source uses internal.referrals.generateCode (value 'referrals.generateCode')
    expect(mockConvexMutation).toHaveBeenCalledWith('referrals.generateCode', {
      userId: 'users:abc123',
      customCode: 'launch-partner',
      isAdminIssued: false,
    });
  });
});
