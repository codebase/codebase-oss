/**
 * Credential Vault Service (Q-24)
 *
 * Bridges Express routes to secretsCipher + Convex credentialVault.
 * Encrypts plaintext on the way in, decrypts on the way out.
 * Convex only ever sees ciphertext.
 */
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { encryptSecret, decryptSecret } from './secretsCipher.js';

let _api = null;
async function getApi() {
  if (!_api) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _api = { api: mod.api, internal: mod.internal };
    } catch { /* codegen not run */ }
  }
  return _api;
}

const KEY_VERSION = 1; // bump on key rotation

async function findCredentialMetadata(apis, userId, integrationSlug) {
  const credentials = await convexQuery(apis.internal.credentialVault.list, { userId });
  return credentials.find((credential) => credential.integrationSlug === integrationSlug) || null;
}

/**
 * Store a credential (encrypt then persist to Convex).
 */
export async function storeCredential(userId, { integrationSlug, credentialType, plaintext, label, scope, projectIds, expiresAt }) {
  const apis = await getApi();
  if (!apis) throw new Error('Credential vault unavailable');

  const encrypted = encryptSecret(plaintext);

  await convexMutation(apis.internal.credentialVault.store, {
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
}

/**
 * Retrieve and decrypt a credential.
 */
export async function getCredential(userId, integrationSlug) {
  const apis = await getApi();
  if (!apis) return null;

  const metadata = await findCredentialMetadata(apis, userId, integrationSlug);
  if (!metadata) return null;

  const record = await convexMutation(apis.internal.credentialVault.getEncrypted, {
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
}

/**
 * List credential metadata (no plaintext, no ciphertext).
 */
export async function listCredentials(userId) {
  const apis = await getApi();
  if (!apis) return [];
  return await convexQuery(apis.internal.credentialVault.list, { userId });
}

/**
 * Delete a credential.
 */
export async function deleteCredential(userId, integrationSlug) {
  const apis = await getApi();
  if (!apis) throw new Error('Credential vault unavailable');

  const metadata = await findCredentialMetadata(apis, userId, integrationSlug);
  if (!metadata?._id) return null;

  await convexMutation(apis.internal.credentialVault.remove, {
    credentialId: metadata._id,
    userId,
  });
  return { deleted: true };
}
