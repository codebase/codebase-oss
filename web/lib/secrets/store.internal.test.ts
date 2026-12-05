import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query, mutation, setAdminAuth } = vi.hoisted(() => ({
  query: vi.fn(),
  mutation: vi.fn(),
  setAdminAuth: vi.fn(),
}));

vi.mock('convex/browser', () => ({
  ConvexHttpClient: vi.fn(function (
    this: {
      query: typeof query;
      mutation: typeof mutation;
      setAdminAuth: typeof setAdminAuth;
    },
  ) {
    this.query = query;
    this.mutation = mutation;
    this.setAdminAuth = setAdminAuth;
  }),
}));

vi.mock('@/convex/_generated/api', () => ({
  internal: {
    projectSecrets: {
      getProjectKey: 'internal.projectSecrets.getProjectKey',
      ensureProjectKey: 'internal.projectSecrets.ensureProjectKey',
      listForProject: 'internal.projectSecrets.listForProject',
      setSecret: 'internal.projectSecrets.setSecret',
      deleteSecret: 'internal.projectSecrets.deleteSecret',
      recentEvents: 'internal.projectSecrets.recentEvents',
    },
  },
}));

vi.mock('./crypto', () => ({
  generateDek: vi.fn(() => Buffer.from('12345678901234567890123456789012')),
  wrapDek: vi.fn(() => ({ ciphertext: 'wrapped', iv: 'iv', tag: 'tag' })),
  unwrapDek: vi.fn(() => Buffer.from('12345678901234567890123456789012')),
  encryptValue: vi.fn(() => ({ ciphertext: 'cipher', iv: 'iv', tag: 'tag' })),
  fingerprint: vi.fn(() => '...abc123'),
}));

import { deleteSecret, listSecrets, recentEvents, setSecret } from './store';
import { unwrapDek, encryptValue, generateDek } from './crypto';

describe('project secrets store internal auth bridge', () => {
  beforeEach(() => {
    query.mockReset();
    mutation.mockReset();
    setAdminAuth.mockReset();
    process.env.CONVEX_SELF_HOSTED_URL = 'http://127.0.0.1:3232';
    process.env.CONVEX_SELF_HOSTED_ADMIN_KEY = 'convex-self-hosted|admin';
    delete process.env.NEXT_PUBLIC_CONVEX_URL;
    delete process.env.CONVEX_URL;
  });

  it('uses the internal list query with admin auth', async () => {
    query.mockResolvedValueOnce([
      {
        keyName: 'FOO',
        scope: 'preview',
        valueFingerprint: '...abc123',
        createdAt: 1,
        updatedAt: 2,
      },
    ]);

    const rows = await listSecrets('proj_123', 'user_123');

    expect(setAdminAuth).toHaveBeenCalledWith('convex-self-hosted|admin');
    expect(query).toHaveBeenCalledWith('internal.projectSecrets.listForProject', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
    });
    expect(rows).toEqual([
      {
        keyName: 'FOO',
        scope: 'preview',
        valueFingerprint: '...abc123',
        createdAt: 1,
        updatedAt: 2,
      },
    ]);
  });

  it('uses internal refs for set, delete, and recent-events flows', async () => {
    query.mockResolvedValueOnce(null);
    query.mockResolvedValueOnce({ wrappedDekCiphertext: 'canonical', wrappedDekIv: 'iv', wrappedDekTag: 'tag' });
    mutation.mockResolvedValue(undefined);

    await setSecret({
      projectId: 'proj_123',
      userId: 'user_123',
      keyName: 'FOO',
      value: 'top-secret',
      scope: 'preview',
    });

    expect(query).toHaveBeenNthCalledWith(1, 'internal.projectSecrets.getProjectKey', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
    });
    expect(mutation).toHaveBeenNthCalledWith(
      1,
      'internal.projectSecrets.ensureProjectKey',
      expect.objectContaining({
        projectId: 'proj_123',
        callerUserId: 'user_123',
      }),
    );
    expect(mutation).toHaveBeenNthCalledWith(
      2,
      'internal.projectSecrets.setSecret',
      expect.objectContaining({
        projectId: 'proj_123',
        callerUserId: 'user_123',
        keyName: 'FOO',
        scope: 'preview',
      }),
    );

    mutation.mockReset();
    await deleteSecret({
      projectId: 'proj_123',
      userId: 'user_123',
      keyName: 'FOO',
    });
    expect(mutation).toHaveBeenCalledWith('internal.projectSecrets.deleteSecret', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
      keyName: 'FOO',
    });

    query.mockReset();
    query.mockResolvedValueOnce([
      {
        keyName: 'FOO',
        action: 'set',
        source: 'workspace_ui',
        timestamp: 123,
      },
    ]);

    const events = await recentEvents('proj_123', 'user_123', 10);

    expect(query).toHaveBeenCalledWith('internal.projectSecrets.recentEvents', {
      projectId: 'proj_123',
      callerUserId: 'user_123',
      limit: 10,
    });
    expect(events).toEqual([
      {
        keyName: 'FOO',
        action: 'set',
        source: 'workspace_ui',
        timestamp: 123,
      },
    ]);
  });

  it('encrypts with the canonical winner rather than the proposed first-save key', async () => {
    const proposed = Buffer.alloc(32, 1);
    const canonical = Buffer.alloc(32, 2);
    vi.mocked(generateDek).mockReturnValueOnce(proposed);
    vi.mocked(unwrapDek).mockReturnValueOnce(canonical);
    query.mockResolvedValueOnce(null).mockResolvedValueOnce({
      wrappedDekCiphertext: 'winner', wrappedDekIv: 'winner-iv', wrappedDekTag: 'winner-tag',
    });
    await setSecret({ projectId: 'proj-race', userId: 'user_123', keyName: 'FOO', value: 'dummy', scope: 'preview' });
    expect(unwrapDek).toHaveBeenCalledWith({ ciphertext: 'winner', iv: 'winner-iv', tag: 'winner-tag' });
    expect(encryptValue).toHaveBeenCalledWith('dummy', canonical);
    expect(proposed.every((byte) => byte === 0)).toBe(true);
    expect(canonical.every((byte) => byte === 0)).toBe(true);
  });
});
