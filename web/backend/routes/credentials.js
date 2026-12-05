/**
 * Credential Vault routes — mounted at /api/credentials.
 * Manages encrypted workspace secrets (Q-24).
 */
import { Router } from 'express';
import * as vaultService from '../services/credentialVaultService.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireAuthOrSession } from './oauth.js';
import { requireBrowserSessionCaller } from '../middleware/browserSession.js';

const router = Router();

function getUserId(req) {
  // req.auth.sub is populated by requireAuthOrSession (Bearer JWT or
  // NextAuth session cookie). The legacy req.session/req.user paths
  // never had middleware mounted to populate them, so this helper
  // used to always return null and every route 401'd.
  return req.auth?.sub || req.session?.userId || req.user?.id || null;
}

// ─── List (metadata only, no plaintext) ───────────────────────────
router.get(['/api/credentials', '/credentials'], requireAuthOrSession, requireBrowserSessionCaller, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const list = await vaultService.listCredentials(userId);
    res.json({ credentials: list });
  } catch (_err) {
    res.status(500).json({ error: 'Failed to list credentials' });
  }
});

// ─── Store (encrypts before persisting) ───────────────────────────
router.post(['/api/credentials', '/credentials'], requireAuthOrSession, requireBrowserSessionCaller, rateLimit({ family: 'credentials.store' }), async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  const { integrationSlug, credentialType, plaintext, label, scope, projectIds, expiresAt } = req.body || {};
  if (!integrationSlug || !plaintext || !label) {
    return res.status(400).json({ error: 'integrationSlug, plaintext, and label are required' });
  }

  try {
    const result = await vaultService.storeCredential(userId, {
      integrationSlug,
      credentialType: credentialType || 'api_key',
      plaintext,
      label,
      scope,
      projectIds,
      expiresAt,
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to store credential' });
  }
});

// ─── Retrieve (decrypts) ──────────────────────────────────────────
router.get(['/api/credentials/:slug', '/credentials/:slug'], requireAuthOrSession, requireBrowserSessionCaller, async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const cred = await vaultService.getCredential(userId, req.params.slug);
    if (!cred) return res.status(404).json({ error: 'Credential not found' });
    res.json(cred);
  } catch (_err) {
    res.status(500).json({ error: 'Failed to retrieve credential' });
  }
});

// ─── Delete ───────────────────────────────────────────────────────
router.delete(['/api/credentials/:slug', '/credentials/:slug'], requireAuthOrSession, requireBrowserSessionCaller, rateLimit({ family: 'credentials.delete' }), async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Authentication required' });

  try {
    const deleted = await vaultService.deleteCredential(userId, req.params.slug);
    if (!deleted) return res.status(404).json({ error: 'Credential not found' });
    res.json({ deleted: true });
  } catch (_err) {
    res.status(500).json({ error: 'Failed to delete credential' });
  }
});

export default router;
