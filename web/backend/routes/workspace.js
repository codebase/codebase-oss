/**
 * Q-55: Workspace routes — share token generation and management.
 *
 * Both routes require an authenticated caller who owns the underlying
 * session: minting or revoking a share token for someone else's workspace
 * is a cross-tenant write, so we derive the owner from the verified session
 * and refuse otherwise.
 */
import { Router } from 'express';
import { generateShareToken } from '../lib/shareToken.js';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { requireAuthOrSession } from './oauth.js';

const log = createLogger('WorkspaceRoutes');
const router = Router();

function isAdmin(req) {
  return (req.auth?.scopes || []).includes('admin:*');
}

/** Resolve the owner of a session via the (internal) Convex sessions table. */
async function getSessionOwner(sessionId) {
  const api = await getConvexApi();
  if (!api) return null;
  const session = await convexQuery(api.sessions.get, { sessionId });
  return session ? { userId: session.userId ?? null } : null;
}

/**
 * POST /api/workspace/:id/share
 * Generate a share token for a workspace session. Caller must own the session.
 *
 * Body: { sessionId: string, role: 'editor'|'suggest'|'viewer', expiresAt?: number, label?: string }
 * Returns: { token: string, tokenHash: string }
 */
router.post(['/api/workspace/:id/share', '/workspace/:id/share'], requireAuthOrSession, async (req, res) => {
  try {
    const workspaceId = req.params.id;
    const { sessionId, role, expiresAt, label } = req.body;

    if (!sessionId || !role) {
      return res.status(400).json({ error: 'sessionId and role are required' });
    }
    if (!['editor', 'suggest', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'role must be editor, suggest, or viewer' });
    }

    // Ownership: only the session owner (or an admin) may mint share tokens.
    // 404 (not 403) so we don't confirm which sessionIds exist.
    const owner = await getSessionOwner(sessionId);
    if (!owner || (!isAdmin(req) && (!owner.userId || owner.userId !== req.auth?.sub))) {
      return res.status(404).json({ error: 'Session not found' });
    }

    const { token, tokenHash } = generateShareToken({
      workspaceId,
      sessionId,
      role,
      expiresAt: expiresAt || 0,
    });

    // Persist token hash to Convex for revocation lookups (best-effort)
    try {
      const api = await getConvexApi();
      if (api) {
        await convexMutation(api.shareTokens.create, {
          tokenHash,
          workspaceId,
          sessionId,
          createdBy: req.auth.sub,
          role,
          ...(expiresAt ? { expiresAt } : {}),
          ...(label ? { label } : {}),
        });
      }
    } catch (err) {
      // Non-fatal — token still works without Convex persistence
      log.warn('Failed to persist share token to Convex', { error: err?.message });
    }

    res.json({ token, tokenHash });
  } catch (err) {
    log.error('Share token generation failed', { error: err?.message });
    res.status(500).json({ error: 'Failed to generate share token' });
  }
});

/**
 * DELETE /api/workspace/:id/share/:tokenHash
 * Revoke a share token. Caller must own the workspace session the token
 * belongs to (or be an admin), so one tenant can't revoke another's tokens.
 */
router.delete(['/api/workspace/:id/share/:tokenHash', '/workspace/:id/share/:tokenHash'], requireAuthOrSession, async (req, res) => {
  try {
    const workspaceId = req.params.id;
    const { tokenHash } = req.params;
    const api = await getConvexApi();
    if (!api) return res.status(503).json({ error: 'token store unavailable' });

    const tokens = await convexQuery(api.shareTokens.listByWorkspace, { workspaceId });
    const token = (tokens || []).find((t) => t.tokenHash === tokenHash);
    if (!token) return res.status(404).json({ error: 'token not found' });

    let allowed = isAdmin(req) || token.createdBy === req.auth?.sub;
    if (!allowed) {
      const owner = await getSessionOwner(token.sessionId);
      allowed = !!owner && !!owner.userId && owner.userId === req.auth?.sub;
    }
    if (!allowed) return res.status(404).json({ error: 'token not found' });

    await convexMutation(api.shareTokens.revoke, { tokenHash });
    res.json({ ok: true });
  } catch (err) {
    log.error('Share token revocation failed', { error: err?.message });
    res.status(500).json({ error: 'Failed to revoke token' });
  }
});

// Lazy Convex API loader
let _api = null;
// Every Convex function this router touches (sessions.get, shareTokens.*) is
// declared internal*, so it exists only on the `internal` namespace. Resolving
// `mod.api` here yielded undefined refs and a TypeError at call time.
async function getConvexApi() {
  if (_api) return _api;
  try {
    const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
    _api = mod.internal;
    return _api;
  } catch {
    return null;
  }
}

export default router;
