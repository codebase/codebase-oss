/**
 * @openapi
 * /api/v1/health:
 *   get:
 *     summary: Platform health check
 *     description: Returns aggregate health status including Convex, LLM providers, and uptime.
 *     tags: [Health]
 *     security: []
 *     responses:
 *       200:
 *         description: System healthy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status: { type: string, enum: [healthy, degraded, down] }
 *                 checks: { type: object }
 *                 uptimeSec: { type: integer }
 *                 version: { type: string }
 *                 timestamp: { type: string, format: date-time }
 *       503:
 *         description: System unhealthy
 */
import { Router } from 'express';
import { runHealthChecks } from '../../lib/healthChecks.js';

const router = Router();
const startedAt = Date.now();
const VERSION = process.env.APP_VERSION || process.env.npm_package_version || '1.0.0';

router.get('/api/v1/health', async (_req, res) => {
  const { status, checks } = await runHealthChecks();
  res.status(status === 'down' ? 503 : 200).json({
    status, checks,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    version: VERSION,
    timestamp: new Date().toISOString(),
  });
});

export default router;
