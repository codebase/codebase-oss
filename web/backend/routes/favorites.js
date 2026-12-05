/**
 * Favorites REST routes (code-9frh Phase 1).
 *
 * The Convex favorites.add/remove mutations are internal-only; the
 * browser goes through here. Ownership policy mirrors the sessions
 * routes: anonymous ids pass (no account behind them), any real userId
 * must be proven by a bearer JWT, session cookie, or QA token naming
 * that user — never taken from the body on faith.
 */
import { Router } from 'express';
import { requireSessionOwner } from './sessions.js';
import { convexMutation } from '../lib/convexClient.js';

const router = Router();

const TARGET_TYPES = new Set(['workspace', 'chat', 'project']);

async function getInternalFavorites() {
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  return mod?.internal?.favorites ?? null;
}

router.post('/favorites', requireSessionOwner, async (req, res) => {
  try {
    const { userId, targetType, targetId, label } = req.body || {};
    if (!TARGET_TYPES.has(targetType)) {
      return res.status(400).json({ success: false, error: 'invalid targetType' });
    }
    if (!targetId || typeof targetId !== 'string' || typeof label !== 'string') {
      return res.status(400).json({ success: false, error: 'targetId and label are required' });
    }
    const favorites = await getInternalFavorites();
    if (!favorites) return res.status(503).json({ success: false, error: 'convex unavailable' });
    await convexMutation(favorites.add, { userId, targetType, targetId, label: label.slice(0, 200) });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || 'Failed to add favorite' });
  }
});

router.delete('/favorites/:targetId', requireSessionOwner, async (req, res) => {
  try {
    const { userId } = req.body || {};
    const { targetId } = req.params;
    const favorites = await getInternalFavorites();
    if (!favorites) return res.status(503).json({ success: false, error: 'convex unavailable' });
    await convexMutation(favorites.remove, { userId, targetId });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message || 'Failed to remove favorite' });
  }
});

export default router;
