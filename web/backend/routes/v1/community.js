/**
 * /api/v1/community/* — Builder leaderboard, gallery, and upvotes.
 *
 * The community API is reserved but not live: every endpoint returns 503
 * with `Retry-After` so SDK clients fail predictably instead of 404ing.
 *
 * @openapi
 * tags:
 *   - name: Community
 *     description: Builder leaderboard, gallery, upvotes.
 */
import { Router } from 'express';
import { requireApiKey, optionalApiKey } from '../../middleware/apiKeyAuth.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1Community');

const router = Router();

const NOT_YET_LIVE = {
  error: 'community_api_not_available',
  message: 'The community API is not available in this environment.',
};

const RETRY_AFTER_SECONDS = 60;

function notYetLive(res) {
  res.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
  return res.status(503).json(NOT_YET_LIVE);
}

/**
 * @openapi
 * /api/v1/community/leaderboard:
 *   get:
 *     summary: Builder leaderboard, ranked by score desc.
 *     description: |
 *       Returns the top N builders. Anonymous read; pass an API key only if
 *       you need `viewerHasVoted` annotations on featured-build rows.
 *     tags: [Community]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 50, maximum: 100 }
 *     responses:
 *       200:
 *         description: Leaderboard rows
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 rows:
 *                   type: array
 *                   items: { $ref: '#/components/schemas/CommunityLeaderboardRow' }
 *                 totals:
 *                   type: object
 *                   properties:
 *                     builders: { type: integer }
 *                     publishedBuilds: { type: integer }
 *                     weightedUpvotes: { type: integer }
 *       503: { description: Community API not available }
 */
router.get('/api/v1/community/leaderboard', optionalApiKey(), async (req, res) => {
  log.debug('community.leaderboard', { limit: req.query.limit });
  return notYetLive(res);
});

/**
 * @openapi
 * /api/v1/community/builders/{id}:
 *   get:
 *     summary: One builder's profile + featured build.
 *     tags: [Community]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Builder profile }
 *       404: { description: Builder not found }
 *       503: { description: Community API not available }
 */
router.get('/api/v1/community/builders/:id', optionalApiKey(), async (req, res) => {
  log.debug('community.builder', { id: req.params.id });
  return notYetLive(res);
});

/**
 * @openapi
 * /api/v1/community/me/votes:
 *   get:
 *     summary: List the project ids the authenticated viewer has upvoted.
 *     tags: [Community]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Vote set
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projectIds: { type: array, items: { type: string } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       503: { description: Community API not available }
 */
router.get('/api/v1/community/me/votes', requireApiKey({ scopes: ['community:read'] }), async (req, res) => {
  log.debug('community.me.votes', { userId: req.userId });
  return notYetLive(res);
});

/**
 * @openapi
 * /api/v1/community/projects/{id}/upvote:
 *   post:
 *     summary: Toggle an upvote on a published project.
 *     description: |
 *       Idempotent on `(voter_id, project_id)` — calling twice removes the prior vote.
 *       The vote weight is server-derived from the caller's plan tier and role;
 *       free-tier callers receive 403 `insufficient_plan`.
 *     tags: [Community]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Vote toggled }
 *       400: { description: Self-vote forbidden, or project missing }
 *       403: { description: Insufficient plan }
 *       429: { description: Rate limit exceeded }
 *       503: { description: Community API not available }
 */
router.post(
  '/api/v1/community/projects/:id/upvote',
  requireApiKey({ scopes: ['community:write'] }),
  async (req, res) => {
    log.debug('community.upvote', { userId: req.userId, projectId: req.params.id });
    return notYetLive(res);
  },
);

/**
 * @openapi
 * /api/v1/community/publish:
 *   post:
 *     summary: Publish a project to the community gallery.
 *     description: |
 *       Mirrors `/api/v1/gallery/publish`; the gallery route remains the
 *       canonical write path.
 *     tags: [Community]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       503: { description: Community API not available }
 */
router.post(
  '/api/v1/community/publish',
  requireApiKey({ scopes: ['community:write', 'gallery:write'] }),
  async (req, res) => {
    log.debug('community.publish', { userId: req.userId });
    return notYetLive(res);
  },
);

/**
 * @openapi
 * /api/v1/community/unpublish:
 *   post:
 *     summary: Unpublish a project from the community gallery.
 *     tags: [Community]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       503: { description: Community API not available }
 */
router.post(
  '/api/v1/community/unpublish',
  requireApiKey({ scopes: ['community:write', 'gallery:write'] }),
  async (req, res) => {
    log.debug('community.unpublish', { userId: req.userId });
    return notYetLive(res);
  },
);

/**
 * @openapi
 * /api/v1/community/me/alias:
 *   patch:
 *     summary: Change the authenticated builder's public alias.
 *     tags: [Community]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       503: { description: Community API not available }
 */
router.patch('/api/v1/community/me/alias', requireApiKey({ scopes: ['community:write'] }), async (req, res) => {
  log.debug('community.alias', { userId: req.userId });
  return notYetLive(res);
});

export default router;
