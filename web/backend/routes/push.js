/**
 * Build-complete notify-preference routes. The browser reads and sets the
 * user's "email me when this build finishes" preference; the backend emails
 * them on completion (services/buildNotifier.js).
 *
 * Two callers, two authorization models:
 *   - Signed-in users (settings toggle, or the build-start offer): authorized
 *     by JWT/wallet session (requireAuthOrSession). No projectId needed.
 *   - Anonymous test builders (the launch-day majority): there is no account,
 *     so possession of the anon-owned projectId IS the capability — the same
 *     model as allowAnonProjectOwner in routes/projects.js. They type an email
 *     at build start and we key the pref to their anon externalId.
 *
 * Paths kept under /push (+ /api/push) for backward compatibility with the
 * existing nginx allowlist — new top-level paths 404 at the edge until added.
 */
import { Router } from 'express';
import { requireAuthOrSession, getSessionExternalId } from './oauth.js';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { projectService } from '../services/projectService.js';
import { isEmailEnabled } from '../services/mailerService.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('Push');
const router = Router();

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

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

/**
 * Run requireAuthOrSession inline (not as mounted middleware) so a route can
 * fall back to project-capability auth first. Returns true iff the caller is
 * authenticated; on failure requireAuthOrSession has already sent 401.
 */
async function runAuth(req, res) {
  let ok = false;
  await requireAuthOrSession(req, res, () => { ok = true; });
  return ok && !res.headersSent;
}

/**
 * Authorize the caller and resolve the externalId whose notify pref we touch.
 * Returns { externalId, authEmail } or null (a response has already been sent).
 */
async function resolveNotifyTarget(req, res) {
  const projectId = req.body?.projectId || req.query?.projectId;
  if (projectId) {
    const project = await projectService.getProject(projectId).catch(() => null);
    if (!project || !project.userId) {
      res.status(404).json({ error: 'project not found' });
      return null;
    }
    // Anon-owned project: projectId possession is NOT enough — anon project
    // URLs are shareable/leakable, so the link alone must not grant read of the
    // owner's email or the ability to redirect their build notifications.
    // Require the caller's own anon session to match the project owner, proving
    // they created it.
    if (project.userId.startsWith('anon_')) {
      const sessionExternalId = await getSessionExternalId(req).catch(() => null);
      if (!sessionExternalId || sessionExternalId !== project.userId) {
        res.status(404).json({ error: 'project not found' }); // don't leak existence
        return null;
      }
      return { externalId: project.userId, authEmail: null };
    }
    // Real-user project: the caller must be authenticated as that owner.
    if (!(await runAuth(req, res))) return null;
    if (req.auth?.sub !== project.userId) {
      res.status(404).json({ error: 'project not found' }); // don't leak existence
      return null;
    }
    return { externalId: project.userId, authEmail: req.auth?.email || null };
  }
  // No project context (settings page): must be authenticated.
  if (!(await runAuth(req, res))) return null;
  return { externalId: req.auth.sub, authEmail: req.auth?.email || null };
}

// The caller's current preference. Drives the build-start prompt (show only
// when notifyBuildComplete is undefined) and the settings toggle.
router.get(['/push/config', '/api/push/config'], async (req, res) => {
  const target = await resolveNotifyTarget(req, res);
  if (!target) return; // response already sent
  let notifyBuildComplete; // undefined = never decided
  let email;
  try {
    const internal = await getInternal();
    if (internal) {
      const t = await convexQuery(internal.buildNotify.getNotifyTargets, { userId: target.externalId });
      notifyBuildComplete = t?.notifyBuildComplete;
      email = t?.email;
    }
  } catch (err) {
    log.warn('push/config lookup failed', { error: err.message });
  }
  // Never return the stored email — a projectId-scoped read must not disclose
  // the owner's address. `hasEmail` is enough for the UI. emailEnabled gates
  // the build-start offer (never promise a mail we can't send).
  res.json({ notifyBuildComplete, hasEmail: !!email, emailEnabled: isEmailEnabled() });
});

// Set the build-complete notify preference. enabled=false records the
// "don't ask again / off" choice.
router.post(['/push/build-pref', '/api/push/build-pref'], async (req, res) => {
  const enabled = req.body?.enabled;
  const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  if (typeof enabled !== 'boolean') {
    return res.status(400).json({ error: 'enabled (boolean) required' });
  }
  if (rawEmail && !EMAIL_RE.test(rawEmail)) {
    return res.status(400).json({ error: 'invalid email' });
  }

  const target = await resolveNotifyTarget(req, res);
  if (!target) return; // response already sent

  const email = rawEmail || target.authEmail || undefined;
  if (enabled && !email) {
    return res.status(400).json({ error: 'email required' });
  }

  try {
    const internal = await getInternal();
    if (!internal) return res.status(503).json({ error: 'unavailable' });
    await convexMutation(internal.buildNotify.setPref, { externalId: target.externalId, enabled, email });
    res.json({ ok: true, notifyBuildComplete: enabled });
  } catch (err) {
    log.warn('push/build-pref failed', { error: err.message });
    res.status(500).json({ error: 'failed' });
  }
});

export default router;
