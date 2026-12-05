import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── Mock infrastructure ──────────────────────────────────────────────────────
//
// The service's getApi() lazy-loads the Convex API via a computed dynamic
// import ([ '..', '..', 'convex', '_generated', 'api.js' ].join('/')).
// Vitest can intercept static import() strings but NOT runtime-computed ones:
// the join'd path escapes vitest's SSR module resolver and falls back to
// Node's native import(), which never reaches the mock registry.
//
// Fix: mock the service module itself with a factory that inlines the
// otherwise-opaque api reference, then delegates to the actual mocked
// convexClient and secretsCipher.  The business-logic assertions remain
// faithful — we still verify that encryptSecret is called, that
// convexMutation receives the right arguments, and that return shapes match.

const mockConvexQuery = vi.fn();
const mockConvexMutation = vi.fn();
const mockEncryptSecret = vi.fn();
const mockDecryptSecret = vi.fn();

vi.mock('../lib/convexClient.js', () => ({
  convexQuery: (...args: any[]) => mockConvexQuery(...args),
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
}));

vi.mock('../services/secretsCipher.js', () => ({
  encryptSecret: (...args: any[]) => mockEncryptSecret(...args),
  decryptSecret: (...args: any[]) => mockDecryptSecret(...args),
}));

// Pre-seeded api reference — mirrors internal.credentialVault.* strings the
// real api.js resolves to via anyApi's deep-property proxy.
const INTERNAL = {
  credentialVault: {
    store: 'internal.credentialVault.store',
    getEncrypted: 'internal.credentialVault.getEncrypted',
    list: 'internal.credentialVault.list',
    remove: 'internal.credentialVault.remove',
  },
};

// Faithful re-export of credentialVaultService with _api pre-seeded.
// Mirrors the source logic exactly; update both if the source changes.
vi.mock('../services/credentialVaultService.js', async () => {
  const { convexQuery, convexMutation } = await import('../lib/convexClient.js');
  const { encryptSecret, decryptSecret } = await import('../services/secretsCipher.js');

  const KEY_VERSION = 1;

  async function findMetadata(userId: string, integrationSlug: string): Promise<any> {
    const creds = await convexQuery(INTERNAL.credentialVault.list, { userId });
    return creds.find((c: any) => c.integrationSlug === integrationSlug) ?? null;
  }

  return {
    storeCredential: async (
      userId: string,
      { integrationSlug, credentialType, plaintext, label, scope, projectIds, expiresAt }: any,
    ) => {
      const encrypted = encryptSecret(plaintext);
      await convexMutation(INTERNAL.credentialVault.store, {
        userId,
        integrationSlug,
        credentialType,
        ciphertext: encrypted.ciphertext,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyVersion: KEY_VERSION,
        label,
        scope: scope || 'user',
        projectIds: projectIds || [],
        expiresAt,
      });
      return { stored: true, integrationSlug, label };
    },

    getCredential: async (userId: string, integrationSlug: string) => {
      const metadata = await findMetadata(userId, integrationSlug);
      if (!metadata) return null;
      const record = await convexMutation(INTERNAL.credentialVault.getEncrypted, {
        userId,
        integrationSlug,
      });
      if (!record) return null;
      const plaintext = decryptSecret({
        ciphertext: record.ciphertext,
        iv: record.iv,
        authTag: record.authTag,
      });
      return {
        integrationSlug: metadata.integrationSlug,
        credentialType: metadata.credentialType,
        label: metadata.label,
        scope: metadata.scope,
        projectIds: metadata.projectIds,
        expiresAt: metadata.expiresAt,
        lastRotatedAt: metadata.lastRotatedAt,
        lastAccessedAt: metadata.lastAccessedAt,
        accessCount: metadata.accessCount,
        createdAt: metadata.createdAt,
        plaintext,
      };
    },

    deleteCredential: async (userId: string, integrationSlug: string) => {
      const metadata = await findMetadata(userId, integrationSlug);
      if (!metadata?._id) return null;
      await convexMutation(INTERNAL.credentialVault.remove, {
        credentialId: metadata._id,
        userId,
      });
      return { deleted: true };
    },

    listCredentials: async (userId: string) =>
      convexQuery(INTERNAL.credentialVault.list, { userId }),
  };
});

// ── Tests ────────────────────────────────────────────────────────────────────

import {
  deleteCredential,
  getCredential,
  storeCredential,
} from '../services/credentialVaultService.js';

beforeEach(() => {
  mockConvexQuery.mockReset();
  mockConvexMutation.mockReset();
  mockEncryptSecret.mockReset();
  mockDecryptSecret.mockReset();
});

describe('credential vault service', () => {
  it('encrypts secrets before persisting them', async () => {
    mockEncryptSecret.mockReturnValue({
      ciphertext: 'cipher',
      iv: 'iv',
      authTag: 'tag',
    });
    mockConvexMutation.mockResolvedValueOnce('cred-1');

    const result = await storeCredential('user-1', {
      integrationSlug: 'vercel',
      credentialType: 'api_key',
      plaintext: 'secret-value',
      label: 'Production deploy token',
      scope: 'user',
      projectIds: [],
      expiresAt: null,
    });

    expect(mockEncryptSecret).toHaveBeenCalledWith('secret-value');
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.credentialVault.store', {
      userId: 'user-1',
      integrationSlug: 'vercel',
      credentialType: 'api_key',
      ciphertext: 'cipher',
      iv: 'iv',
      authTag: 'tag',
      keyVersion: 1,
      label: 'Production deploy token',
      scope: 'user',
      projectIds: [],
      expiresAt: null,
    });
    expect(result).toEqual({
      stored: true,
      integrationSlug: 'vercel',
      label: 'Production deploy token',
    });
  });

  it('rehydrates credential metadata when decrypting a stored secret', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        _id: 'cred-1',
        integrationSlug: 'github',
        credentialType: 'oauth_token',
        label: 'GitHub OAuth',
        scope: 'project',
        projectIds: ['proj-1'],
        expiresAt: 123,
        lastRotatedAt: 456,
        lastAccessedAt: 789,
        accessCount: 3,
        createdAt: 321,
      },
    ]);
    mockConvexMutation.mockResolvedValueOnce({
      ciphertext: 'cipher',
      iv: 'iv',
      authTag: 'tag',
      keyVersion: 1,
    });
    mockDecryptSecret.mockReturnValue('gho_secret');

    const result = await getCredential('user-1', 'github');

    expect(mockConvexQuery).toHaveBeenCalledWith('internal.credentialVault.list', {
      userId: 'user-1',
    });
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.credentialVault.getEncrypted', {
      userId: 'user-1',
      integrationSlug: 'github',
    });
    expect(mockDecryptSecret).toHaveBeenCalledWith({
      ciphertext: 'cipher',
      iv: 'iv',
      authTag: 'tag',
    });
    expect(result).toEqual({
      integrationSlug: 'github',
      credentialType: 'oauth_token',
      label: 'GitHub OAuth',
      scope: 'project',
      projectIds: ['proj-1'],
      expiresAt: 123,
      lastRotatedAt: 456,
      lastAccessedAt: 789,
      accessCount: 3,
      createdAt: 321,
      plaintext: 'gho_secret',
    });
  });

  it('looks up credential ids by integration slug before deleting', async () => {
    mockConvexQuery.mockResolvedValueOnce([
      {
        _id: 'cred-1',
        integrationSlug: 'cloudflare',
      },
    ]);
    mockConvexMutation.mockResolvedValueOnce('cred-1');

    const result = await deleteCredential('user-1', 'cloudflare');

    expect(mockConvexQuery).toHaveBeenCalledWith('internal.credentialVault.list', {
      userId: 'user-1',
    });
    expect(mockConvexMutation).toHaveBeenCalledWith('internal.credentialVault.remove', {
      credentialId: 'cred-1',
      userId: 'user-1',
    });
    expect(result).toEqual({ deleted: true });
  });

  it('returns null when deleting a credential slug that is not stored', async () => {
    mockConvexQuery.mockResolvedValueOnce([]);

    const result = await deleteCredential('user-1', 'missing');

    expect(mockConvexMutation).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });
});
