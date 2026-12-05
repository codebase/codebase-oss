import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mutation, setAdminAuth } = vi.hoisted(() => ({
  mutation: vi.fn(),
  setAdminAuth: vi.fn(),
}));

vi.mock('convex/browser', () => ({
  ConvexHttpClient: vi.fn(function (this: { mutation: typeof mutation; setAdminAuth: typeof setAdminAuth }) {
    this.mutation = mutation;
    this.setAdminAuth = setAdminAuth;
  }),
}));

vi.mock('@/convex/_generated/api', () => ({
  internal: { users: { authorizeSignIn: 'users.authorizeSignIn' } },
}));

import { authorizeConvexUser } from './ensureConvexUser';

describe('authorizeConvexUser', () => {
  const originalUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const originalAdminKey = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;

  beforeEach(() => {
    mutation.mockReset();
    setAdminAuth.mockReset();
    mutation.mockResolvedValue({ allowed: true, reason: 'open', isNew: true, inviteRedeemed: false });
    process.env.NEXT_PUBLIC_CONVEX_URL = 'http://127.0.0.1:3232';
    process.env.CONVEX_SELF_HOSTED_ADMIN_KEY = 'test-admin-key';
  });

  afterEach(() => {
    if (originalUrl === undefined) delete process.env.NEXT_PUBLIC_CONVEX_URL;
    else process.env.NEXT_PUBLIC_CONVEX_URL = originalUrl;
    if (originalAdminKey === undefined) delete process.env.CONVEX_SELF_HOSTED_ADMIN_KEY;
    else process.env.CONVEX_SELF_HOSTED_ADMIN_KEY = originalAdminKey;
  });

  it('calls users.authorizeSignIn with profile fields and the invite code', async () => {
    const result = await authorizeConvexUser({
      email: 'alice@test.com',
      name: 'Alice',
      image: 'https://example.com/a.png',
    }, ' launch-code ');

    expect(result.allowed).toBe(true);
    expect(setAdminAuth).toHaveBeenCalledWith('test-admin-key');
    expect(mutation).toHaveBeenCalledWith('users.authorizeSignIn', {
      externalId: 'alice@test.com',
      email: 'alice@test.com',
      name: 'Alice',
      avatarUrl: 'https://example.com/a.png',
      inviteCode: 'launch-code',
    });
  });

  it('returns a denied result when the provider supplies no identity', async () => {
    await expect(authorizeConvexUser({ name: null, email: null, image: null })).resolves.toMatchObject({
      allowed: false,
      reason: 'identity_missing',
    });
    expect(mutation).not.toHaveBeenCalled();
  });

  it('fails closed when Convex admission is not configured', async () => {
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
    delete process.env.CONVEX_URL;
    await expect(authorizeConvexUser({ email: 'x@test.com' })).rejects.toThrow('not configured');
  });

  it('fails closed when the admission mutation fails', async () => {
    mutation.mockRejectedValueOnce(new Error('convex down'));
    await expect(authorizeConvexUser({ email: 'x@test.com' })).rejects.toThrow('convex down');
  });
});
