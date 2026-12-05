/**
 * Account-settings HTTP endpoints — backed by Convex internal mutations.
 *
 * Why these exist: the Convex client on the browser has no auth
 * integration, so Convex `mutation`s that take externalId from args
 * are reachable from anyone with a Convex URL and easily exploited
 * to mutate another user's profile / preferences. Demoting to
 * `internalMutation` requires a trusted caller — this Express tier
 * is that caller, and it validates the NextAuth session cookie
 * before deriving externalId from it.
 *
 * Endpoints:
 *   POST /api/settings/profile       { name, avatarUrl?, walletAddress? }
 *   POST /api/settings/preferences   { theme, language, ... }
 *   GET  /api/settings/export        account privacy export snapshot
 *   POST /api/settings/delete-account { confirmation: "DELETE", reason? }
 */
import { Router } from 'express';
import { convexMutation } from '../lib/convexClient.js';
import { requireAuthOrSession } from './oauth.js';
import { requireBrowserSessionCaller } from '../middleware/browserSession.js';
import { createLogger } from '../lib/logger.js';
import { getBuildQueueStats } from '../lib/buildQueue.js';

const router = Router();
const log = createLogger('AccountSettings');

let _internal = null;
async function getInternal() {
  if (!_internal) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _internal = mod.internal;
    } catch { /* not generated yet */ }
  }
  return _internal;
}

router.post(['/api/settings/profile', '/settings/profile'], requireAuthOrSession, async (req, res) => {
  const externalId = req.auth?.sub;
  if (!externalId) return res.status(401).json({ error: 'no session' });

  const { name, avatarUrl, walletAddress } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'name required (non-empty string)' });
  }

  try {
    const internal = await getInternal();
    if (!internal?.accountSettings?.updateProfile) {
      return res.status(503).json({ error: 'account settings unavailable' });
    }
    await convexMutation(internal.accountSettings.updateProfile, {
      externalId,
      name,
      avatarUrl,
      walletAddress,
    });
    return res.status(204).end();
  } catch (err) {
    log.error('updateProfile error', { externalId, error: err?.message });
    return res.status(500).json({ error: err?.message || 'server_error' });
  }
});

router.post(['/api/settings/preferences', '/settings/preferences'], requireAuthOrSession, async (req, res) => {
  const externalId = req.auth?.sub;
  if (!externalId) return res.status(401).json({ error: 'no session' });

  const body = req.body || {};
  // Light shape validation — the Convex mutation enforces the full
  // schema via v.* validators, so we mainly guard against missing
  // fields that would 400 there anyway.
  for (const key of ['theme', 'language', 'chatPosition', 'editorFont']) {
    if (typeof body[key] !== 'string') {
      return res.status(400).json({ error: `${key} required (string)` });
    }
  }

  try {
    const internal = await getInternal();
    if (!internal?.accountSettings?.updatePreferences) {
      return res.status(503).json({ error: 'account settings unavailable' });
    }
    await convexMutation(internal.accountSettings.updatePreferences, {
      externalId,
      theme: body.theme,
      language: body.language,
      chatPosition: body.chatPosition,
      rtl: !!body.rtl,
      sidebarCollapsed: !!body.sidebarCollapsed,
      editorFont: body.editorFont,
      editorFontSize: typeof body.editorFontSize === 'number' ? body.editorFontSize : 14,
      defaultModel: typeof body.defaultModel === 'string' ? body.defaultModel : '',
      fallbackModel: typeof body.fallbackModel === 'string' ? body.fallbackModel : '',
      autoSelectCheapest: !!body.autoSelectCheapest,
      preferOpenWeight: !!body.preferOpenWeight,
      showModelCost: !!body.showModelCost,
      showThinkingTokens: !!body.showThinkingTokens,
      notifyDeploySuccess: body.notifyDeploySuccess !== false,
      notifyDeployFailure: body.notifyDeployFailure !== false,
      notifyDomainStatus: body.notifyDomainStatus !== false,
      notifyInvoiceFailures: body.notifyInvoiceFailures !== false,
      notifySecurityAlerts: body.notifySecurityAlerts !== false,
      notifyIncidentEmails: body.notifyIncidentEmails !== false,
    });
    return res.status(204).end();
  } catch (err) {
    log.error('updatePreferences error', { externalId, error: err?.message });
    return res.status(500).json({ error: err?.message || 'server_error' });
  }
});

router.get(['/api/settings/export', '/settings/export'], requireAuthOrSession, requireBrowserSessionCaller, async (req, res) => {
  const externalId = req.auth?.sub;
  if (!externalId) return res.status(401).json({ error: 'no session' });

  try {
    const internal = await getInternal();
    if (!internal?.accountSettings?.exportPrivacySnapshot) {
      return res.status(503).json({ error: 'privacy export unavailable' });
    }
    const snapshot = await convexMutation(internal.accountSettings.exportPrivacySnapshot, { externalId });
    const filenameDate = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="codebase-privacy-export-${filenameDate}.json"`);
    return res.status(200).send(JSON.stringify(snapshot, null, 2));
  } catch (err) {
    log.error('exportPrivacySnapshot error', { externalId, error: err?.message });
    return res.status(500).json({ error: err?.message || 'server_error' });
  }
});

router.post(['/api/settings/delete-account', '/settings/delete-account'], requireAuthOrSession, requireBrowserSessionCaller, async (req, res) => {
  const externalId = req.auth?.sub;
  if (!externalId) return res.status(401).json({ error: 'no session' });

  const body = req.body || {};
  if (body.confirmation !== 'DELETE') {
    return res.status(400).json({ error: 'Type DELETE to request account deletion' });
  }

  try {
    const internal = await getInternal();
    if (!internal?.accountSettings?.requestAccountDeletion) {
      return res.status(503).json({ error: 'account deletion unavailable' });
    }
    const request = await convexMutation(internal.accountSettings.requestAccountDeletion, {
      externalId,
      confirmation: body.confirmation,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
    });
    return res.status(202).json(request);
  } catch (err) {
    log.error('requestAccountDeletion error', { externalId, error: err?.message });
    return res.status(500).json({ error: err?.message || 'server_error' });
  }
});

router.get(['/api/settings/usage-queue', '/settings/usage-queue'], requireAuthOrSession, async (req, res) => {
  const externalId = req.auth?.sub;
  if (!externalId) return res.status(401).json({ error: 'no session' });

  try {
    const counts = await getBuildQueueStats();
    return res.json({
      queue: {
        active: Math.max(0, Number(counts?.active || 0)),
        waiting: Math.max(0, Number(counts?.waiting || 0)),
        delayed: Math.max(0, Number(counts?.delayed || 0)),
        completed: Math.max(0, Number(counts?.completed || 0)),
        failed: Math.max(0, Number(counts?.failed || 0)),
        updatedAt: Date.now(),
      },
    });
  } catch (err) {
    log.warn('usageQueue error', { externalId, error: err?.message });
    return res.status(503).json({ error: 'build queue unavailable' });
  }
});

export default router;
