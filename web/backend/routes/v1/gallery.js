/**
 * @openapi
 * /api/v1/gallery:
 *   get:
 *     summary: Browse published projects
 *     tags: [Gallery]
 *     security: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 20, maximum: 100 }
 *       - in: query
 *         name: sort
 *         schema: { type: string, enum: [recent, popular], default: recent }
 *     responses:
 *       200:
 *         description: Gallery listing
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projects: { type: array, items: { type: object } }
 *                 total: { type: integer }
 *       500:
 *         description: Internal server error
 *
 * /api/v1/gallery/publish:
 *   post:
 *     summary: Publish a project to the gallery
 *     tags: [Gallery]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [projectId]
 *             properties:
 *               projectId: { type: string }
 *               title: { type: string }
 *               description: { type: string, maxLength: 500 }
 *               tags: { type: array, items: { type: string } }
 *     responses:
 *       200:
 *         description: Published successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 projectId: { type: string }
 *                 snapshotDir: { type: string }
 *                 securityBadge: { type: string }
 *       400:
 *         description: Publish blocked (security findings or validation)
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — not the project owner or missing scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/gallery/unpublish:
 *   post:
 *     summary: Remove a project from the gallery
 *     tags: [Gallery]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [projectId]
 *             properties:
 *               projectId: { type: string }
 *     responses:
 *       200:
 *         description: Unpublished
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       500:
 *         description: Internal server error
 *
 * /api/v1/gallery/{id}:
 *   get:
 *     summary: Get a published project
 *     tags: [Gallery]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Project details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 project: { type: object }
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 */
import { Router } from 'express';
import { TITLE_MAX, DESCRIPTION_MAX, TAGS_MAX, PAGE_LIMIT_MAX } from '../../constants/api.js';
import { requireApiKey, optionalApiKey } from '../../middleware/apiKeyAuth.js';
import {
  publishProject, unpublishProject, listGallery, getPublishedProject,
} from '../../services/galleryService.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1Gallery');

const router = Router();

router.get('/api/v1/gallery', optionalApiKey(), async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, PAGE_LIMIT_MAX);
    const sort = req.query.sort || 'recent';
    const result = await listGallery({ limit, sort, cursor: req.query.cursor });
    res.json(result);
  } catch (err) {
    log.warn('v1.list_gallery failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list gallery' });
  }
});

router.get('/api/v1/gallery/:id', optionalApiKey(), async (req, res) => {
  try {
    const project = await getPublishedProject(req.params.id);
    if (!project) return res.status(404).json({ error: 'Not found' });
    res.json({ project });
  } catch (err) {
    log.warn('v1.get_gallery_project failed', { error: err.message });
    res.status(500).json({ error: 'Failed to get project' });
  }
});

router.post('/api/v1/gallery/publish', requireApiKey({ scopes: ['gallery:write'] }), async (req, res) => {
  try {
    const { projectId, title, description, tags } = req.body || {};
    if (!projectId) return res.status(400).json({ error: 'projectId required' });
    if (title && title.length > TITLE_MAX) return res.status(400).json({ error: 'title must be ≤200 characters' });
    if (description && description.length > DESCRIPTION_MAX) return res.status(400).json({ error: 'description must be ≤500 characters' });
    if (tags && tags.length > TAGS_MAX) return res.status(400).json({ error: 'max 10 tags' });
    const result = await publishProject(req.userId, projectId, {
      title: (title || 'Untitled').slice(0, TITLE_MAX), description: (description || '').slice(0, DESCRIPTION_MAX), tags: (tags || []).slice(0, TAGS_MAX),
    });
    res.json({ success: true, ...result });
  } catch (err) {
    const status = err.message?.includes('Not your') ? 403
      : err.code === 'sast_critical_findings' ? 422 : 400;
    res.status(status).json({ error: err.message, code: err.code, findings: err.findings });
  }
});

router.post('/api/v1/gallery/unpublish', requireApiKey({ scopes: ['gallery:write'] }), async (req, res) => {
  try {
    const { projectId } = req.body || {};
    if (!projectId) return res.status(400).json({ error: 'projectId required' });
    await unpublishProject(req.userId, projectId);
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

export default router;
