/**
 * @openapi
 * /api/v1/whoami:
 *   get:
 *     summary: Introspect current identity
 *     description: Returns the authenticated user's ID, granted scopes, key metadata, and rate limit tier. Useful for verifying API key configuration.
 *     tags: [Platform]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Current identity
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 userId: { type: string }
 *                 scopes: { type: array, items: { type: string } }
 *                 keyPrefix: { type: string, nullable: true, description: 'First 16 chars of the key (null for static keys)' }
 *                 environment: { type: string, enum: [live, test] }
 *                 expiresAt: { type: integer, nullable: true }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 */
import { Router } from 'express';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';

const router = Router();

router.get('/api/v1/whoami', requireApiKey(), (req, res) => {
  res.json({
    userId: req.userId,
    scopes: req.apiKey?.scopes || [],
    keyPrefix: req.apiKey?.prefix || null,
    environment: req.apiKey?.environment || 'live',
    expiresAt: req.apiKey?.expiresAt || null,
  });
});

export default router;
