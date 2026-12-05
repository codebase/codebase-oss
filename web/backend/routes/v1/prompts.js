/**
 * @openapi
 * /api/v1/prompts/health:
 *   get:
 *     summary: Prompts Convex health probe
 *     tags: [Prompts]
 *     security: []
 *     responses:
 *       200:
 *         description: Health status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 enabled: { type: boolean }
 *                 backend: { type: string }
 *
 * /api/v1/prompts/shared/stats:
 *   get:
 *     summary: Live aggregate counts for the shared catalog
 *     description: Total prompt count and per-tag counts. Computed live from `prompt_stat`; **never** a precomputed snapshot. Returns the real total — no 500-row cap.
 *     tags: [Prompts]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: scope
 *         schema: { type: string, enum: [system, public] }
 *         description: Aggregation scope. Defaults to `system`.
 *     responses:
 *       200:
 *         description: Stats payload
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 totalPrompts: { type: integer }
 *                 counts:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       tag: { type: string }
 *                       count: { type: integer }
 *                 computedAt: { type: integer }
 *                 live: { type: boolean }
 *       503:
 *         description: Prompts module disabled
 *
 * /api/v1/prompts/shared:
 *   get:
 *     summary: Paginated shared catalog
 *     tags: [Prompts]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: query
 *         schema: { type: string }
 *       - in: query
 *         name: tag
 *         schema: { type: string }
 *       - in: query
 *         name: cursor
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 200 }
 *     responses:
 *       200:
 *         description: Page of shared prompts
 *
 * /api/v1/prompts/shared/sample:
 *   get:
 *     summary: Small sample for suggestion chips
 *     tags: [Prompts]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: count
 *         schema: { type: integer, minimum: 1, maximum: 50 }
 *     responses:
 *       200:
 *         description: Sample list
 *
 * /api/v1/prompts/me:
 *   get:
 *     summary: User's prompt library
 *     tags: [Prompts]
 *     description: Identity is derived from the authenticated session, bearer token, or API key.
 *     security:
 *       - ApiKeyAuth: []
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: tag
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer }
 *     responses:
 *       200:
 *         description: User prompts
 *
 * /api/v1/prompts:
 *   post:
 *     summary: Create a prompt
 *     tags: [Prompts]
 *     description: Ownership is derived from the authenticated session, bearer token, or API key.
 *     security:
 *       - ApiKeyAuth: []
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, content, visibility]
 *             properties:
 *               title: { type: string }
 *               content: { type: string }
 *               description: { type: string }
 *               tags: { type: array, items: { type: string } }
 *               visibility: { type: string, enum: [private, public] }
 *     responses:
 *       200:
 *         description: Created
 */
import { Router } from 'express';
import { createLogger } from '../../lib/logger.js';
import { isConvexAvailable } from '../../lib/convexClient.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { requireAuthOrSession } from '../oauth.js';
import * as promptsService from '../../services/promptsService.js';

const log = createLogger('V1Prompts');

const router = Router();

// The reverse proxy at 10.0.0.241 strips a leading `/api/` before
// forwarding to this backend, so requests for `/api/v1/prompts/*` arrive
// as `/v1/prompts/*`. Local calls (curl 127.0.0.1:3001) keep the prefix
// intact. Alias the unprefixed form to the canonical path so both work
// without per-route duplication.
router.use((req, _res, next) => {
  if (req.url.startsWith('/v1/prompts')) {
    req.url = '/api' + req.url;
  }
  next();
});

function promptUserId(req) {
  return req.promptsUserId || req.userId || req.auth?.sub || req.session?.userId || req.user?.id || null;
}

function requirePromptIdentity() {
  return (req, res, next) => {
    if (req.headers['x-api-key']) {
      return requireApiKey()(req, res, () => {
        req.promptsUserId = req.userId || null;
        next();
      });
    }

    return requireAuthOrSession(req, res, () => {
      req.promptsUserId = promptUserId(req);
      if (!req.promptsUserId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      next();
    });
  };
}

// ─── Health ──────────────────────────────────────────────────────────────

router.get('/api/v1/prompts/health', async (_req, res) => {
  const health = await isConvexAvailable().catch(() => ({ available: false }));
  res.json({
    enabled: Boolean(health?.available),
    backend: 'convex',
    error: health?.error ?? null,
  });
});

// ─── Public / shared reads (no auth) ────────────────────────────────────

router.get('/api/v1/prompts/shared/stats', async (req, res) => {
  try {
    const scope = req.query.scope === 'public' ? 'public' : 'system';
    const stats = await promptsService.getStats({ scope });
    res.json(stats);
  } catch (err) {
    handleError(res, err, 'getStats');
  }
});

router.get('/api/v1/prompts/shared', async (req, res) => {
  try {
    const { tag, query, cursor, limit } = req.query;
    const page = await promptsService.listSharedPrompts({
      tag: tag || null,
      query: query || null,
      cursor: cursor || null,
      limit: limit ? Number(limit) : 50,
    });
    res.json(page);
  } catch (err) {
    handleError(res, err, 'listSharedPrompts');
  }
});

router.get('/api/v1/prompts/shared/sample', async (req, res) => {
  try {
    const count = req.query.count ? Number(req.query.count) : 20;
    const sample = await promptsService.listSharedSample({ count });
    res.json({ prompts: sample });
  } catch (err) {
    handleError(res, err, 'listSharedSample');
  }
});

router.get('/api/v1/prompts/shared/tags', async (_req, res) => {
  try {
    const tags = await promptsService.listTags({ scope: 'system' });
    res.json({ tags });
  } catch (err) {
    handleError(res, err, 'listSharedTags');
  }
});

// ─── User reads ──────────────────────────────────────────────────────────

router.get('/api/v1/prompts/me', requirePromptIdentity(), async (req, res) => {
  try {
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    const prompts = await promptsService.listUserPrompts({
      userId,
      tag: req.query.tag || null,
      limit: req.query.limit ? Number(req.query.limit) : 100,
    });
    res.json({ prompts });
  } catch (err) {
    handleError(res, err, 'listUserPrompts');
  }
});

router.get('/api/v1/prompts/me/tags', requirePromptIdentity(), async (req, res) => {
  try {
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    const tags = await promptsService.listUserTags({ userId });
    res.json({ tags });
  } catch (err) {
    handleError(res, err, 'listUserTags');
  }
});

// ─── Writes ──────────────────────────────────────────────────────────────

router.post('/api/v1/prompts', requirePromptIdentity(), async (req, res) => {
  try {
    const userId = promptUserId(req);
    const { title, content, description, tags, visibility } = req.body || {};
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    if (!title || !content) {
      return res.status(400).json({ error: 'title and content required' });
    }
    const result = await promptsService.createPrompt({
      userId,
      title,
      content,
      description,
      tags: Array.isArray(tags) ? tags : [],
      visibility: visibility === 'public' ? 'public' : 'private',
    });
    res.json(result);
  } catch (err) {
    handleError(res, err, 'createPrompt');
  }
});

router.patch('/api/v1/prompts/:clientPromptId', requirePromptIdentity(), async (req, res) => {
  try {
    const { clientPromptId } = req.params;
    const userId = promptUserId(req);
    const { title, content, description, tags, visibility } = req.body || {};
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    await promptsService.updatePrompt({
      clientPromptId,
      userId,
      title,
      content,
      description,
      tags,
      visibility,
    });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, 'updatePrompt');
  }
});

router.delete('/api/v1/prompts/:clientPromptId', requirePromptIdentity(), async (req, res) => {
  try {
    const { clientPromptId } = req.params;
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    await promptsService.deletePrompt({ clientPromptId, userId });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, 'deletePrompt');
  }
});

router.post('/api/v1/prompts/:clientPromptId/favorite', requirePromptIdentity(), async (req, res) => {
  try {
    const { clientPromptId } = req.params;
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    await promptsService.toggleFavorite({ clientPromptId, userId });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, 'toggleFavorite');
  }
});

router.post('/api/v1/prompts/:clientPromptId/usage', requirePromptIdentity(), async (req, res) => {
  try {
    const { clientPromptId } = req.params;
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    await promptsService.incrementUsage({ clientPromptId, userId });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, 'incrementUsage');
  }
});

router.post('/api/v1/prompts/:clientPromptId/edit-count', requirePromptIdentity(), async (req, res) => {
  try {
    const { clientPromptId } = req.params;
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    await promptsService.incrementEditCount({ clientPromptId, userId });
    res.json({ ok: true });
  } catch (err) {
    handleError(res, err, 'incrementEditCount');
  }
});

router.post('/api/v1/prompts/:clientPromptId/save', requirePromptIdentity(), async (req, res) => {
  try {
    const { clientPromptId } = req.params;
    const userId = promptUserId(req);
    if (!userId) return res.status(401).json({ error: 'Authentication required' });
    const result = await promptsService.saveToLibrary({
      sourceClientPromptId: clientPromptId,
      userId,
    });
    res.json(result);
  } catch (err) {
    handleError(res, err, 'saveToLibrary');
  }
});

// ─── Error handler ───────────────────────────────────────────────────────

function handleError(res, err, op) {
  // Translate domain error codes into HTTP status codes.
  const code = err.code || '';
  const status = err.status || statusForCode(code);
  if (status >= 500) {
    log.error(`prompts.${op}.failed`, { code, error: err.message });
  } else {
    log.info(`prompts.${op}.rejected`, { code });
  }
  res.status(status).json({ error: code || err.message || 'unknown_error' });
}

function statusForCode(code) {
  switch (code) {
    case 'OWNER_ONLY':
    case 'SYSTEM_RESERVED':
    case 'BRIDGE_IDENTITY_REQUIRED':
      return 403;
    case 'PROMPT_NOT_FOUND':
      return 404;
    case 'DUPLICATE_CLIENT_PROMPT_ID':
    case 'DUPLICATE_IN_LIBRARY':
      return 409;
    case 'INVALID_TITLE':
    case 'INVALID_CONTENT':
    case 'INVALID_DESCRIPTION':
    case 'INVALID_TAG':
    case 'TOO_MANY_TAGS':
    case 'INVALID_VISIBILITY':
    case 'INVALID_OWNER':
    case 'BAD_INPUT':
      return 400;
    case 'PROMPTS_BACKEND_DISABLED':
      return 503;
    default:
      return 500;
  }
}

export default router;
