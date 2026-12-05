/**
 * /api/v1/ — Versioned REST API Router (Q-79)
 *
 * Aggregates all v1 route modules into a single router for mounting in server.js.
 * Sets API-Version and X-Request-Id headers on every response.
 */
import { Router } from 'express';
import healthRoutes from './health.js';
import modelsRoutes from './models.js';
import creditsRoutes from './credits.js';
import projectsRoutes from './projects.js';
import buildsRoutes from './builds.js';
import deploysRoutes from './deploys.js';
import galleryRoutes from './gallery.js';
import apiKeysRoutes from './apiKeys.js';
import sessionsRoutes from './sessions.js';
import adminRoutes from './admin.js';
import inferenceRoutes from './inference.js';
import billingRoutes from './billing.js';
import whoamiRoutes from './whoami.js';
import accountActivityRoutes from './accountActivity.js';
import enhancePromptRoutes from './enhancePrompt.js';
import promptsRoutes from './prompts.js';
import communityRoutes from './community.js';
import searchRoutes from './search.js';
import proofRoutes from './proof.js';

const router = Router();

// API versioning + request-id headers on every v1 response
router.use('/api/v1', (req, res, next) => {
  res.setHeader('API-Version', '1.0');
  res.setHeader('X-Request-Id', req.correlationId || req.headers['x-correlation-id'] || '');
  next();
});

router.use(healthRoutes);
router.use(modelsRoutes);
router.use(creditsRoutes);
router.use(projectsRoutes);
router.use(buildsRoutes);
router.use(deploysRoutes);
router.use(galleryRoutes);
router.use(apiKeysRoutes);
router.use(sessionsRoutes);
router.use(adminRoutes);
router.use(inferenceRoutes);
router.use(billingRoutes);
router.use(whoamiRoutes);
router.use(accountActivityRoutes);
router.use(enhancePromptRoutes);
router.use(promptsRoutes);
router.use(communityRoutes);
router.use(searchRoutes);
router.use(proofRoutes);

export default router;
