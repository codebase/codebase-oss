/**
 * @openapi
 * /api/v1/deploys:
 *   post:
 *     summary: Deploy a project
 *     description: Deploy a built project to Vercel, Netlify, first-party Codebase hosting, DigitalOcean App Platform, or GitHub Pages.
 *     tags: [Deploys]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [projectId, provider]
 *             properties:
 *               projectId: { type: string }
 *               provider: { type: string, enum: [vercel, netlify, codebase, digitalocean, github-pages] }
 *               name: { type: string, description: 'Optional deploy name' }
 *               target:
 *                 type: object
 *                 description: 'Provider-specific target. DigitalOcean requires appId; GitHub Pages requires repository in owner/repo form and optionally branch/path.'
 *                 additionalProperties: true
 *     responses:
 *       200:
 *         description: Deploy initiated with a third-party provider
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 deployId: { type: string }
 *                 provider: { type: string }
 *                 status: { type: string }
 *                 url: { type: string }
 *       202:
 *         description: "Codebase publish accepted. The build and upload run in the background; poll the poll path until status is ready (with url) or error (with code and message)."
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 deployId: { type: string }
 *                 provider: { type: string, enum: [codebase] }
 *                 status: { type: string, enum: [building] }
 *                 poll: { type: string, example: '/api/v1/deploys/codebase/cb-proj-1-1700000000000' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       409:
 *         description: "A publish of this project is already running (code PUBLISH_IN_PROGRESS, with its deployId and poll path), or the site was taken down."
 *       422:
 *         description: "The project cannot be published as a static site (code NEXT_SERVER_FEATURES)."
 *
 * /api/v1/deploys/{provider}/{deployId}:
 *   get:
 *     summary: Get deploy status
 *     tags: [Deploys]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: provider
 *         required: true
 *         schema: { type: string, enum: [vercel, netlify, codebase, digitalocean, github-pages] }
 *       - in: path
 *         name: deployId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: "Deploy status. A Codebase publish reads building until it is ready (url, plus listing for a Base app) or error (code such as BUILD_FAILED, LAUNCH_CHECKS_FAILED or interrupted, and a readable message)."
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 deployId: { type: string }
 *                 status: { type: string, enum: [queued, building, ready, error] }
 *                 url: { type: string }
 *                 code: { type: string }
 *                 message: { type: string }
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *
 * /api/v1/deploys/{deployId}/rollback:
 *   post:
 *     summary: Roll a Codebase-hosted site back to an earlier deploy
 *     description: Re-points the project's hosted site at the files of an earlier ready Codebase deploy of the same project (one still kept by retention) and records the rollback as a new deploy.
 *     tags: [Deploys]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: deployId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Site now serves the earlier deploy
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 deployId: { type: string }
 *                 rolledBackFrom: { type: string }
 *                 status: { type: string }
 *                 url: { type: string }
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         description: "The deploy did not finish, its files were pruned, or the site was taken down (see code)."
 *
 * /api/v1/projects/{projectId}/deploys:
 *   get:
 *     summary: List a project's deploys
 *     description: "Newest first. The Codebase deploy the hosted site currently serves has live set to true."
 *     tags: [Deploys]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
 *     responses:
 *       200:
 *         description: Deploy history
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *
 * /api/v1/projects/{projectId}/site:
 *   delete:
 *     summary: Unpublish a Codebase-hosted site
 *     description: Takes the hosted site offline (its address answers 404). Deploy files are kept, so a rollback or a new deploy brings it back. Gallery listings are managed separately under /api/v1/gallery.
 *     tags: [Deploys]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: projectId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: "Site unpublished (unpublished is false when it was not live)."
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
import { Router } from 'express';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { deriveBuildCreationIdentity, rateLimit } from '../../middleware/rateLimit.js';
import {
  deployToVercel, deployToNetlify, pollVercel, pollNetlify,
  deployToDigitalOcean, pollDigitalOcean, deployToGithubPages, pollGithubPages,
} from '../../services/deployService.js';
import { pollCodebase } from '../../services/codebaseDeployProvider.js';
import { startCodebasePublish } from '../../services/codebasePublishJobs.js';
import { projectService } from '../../services/projectService.js';
import { preparePublish, publishEntitlementRefusal } from '../../services/publishGate.js';
import { deployErrorResponse } from '../../services/deployErrors.js';
import { listProjectDeploys, rollbackDeploy, unpublishSite } from '../../services/codebaseSiteService.js';
import { createLogger } from '../../lib/logger.js';
import { convexQuery } from '../../lib/convexClient.js';

const log = createLogger('V1Deploys');
const router = Router();

// Codebase publishes run in the background (startCodebasePublish).
const CREATORS = {
  vercel: deployToVercel,
  netlify: deployToNetlify,
  codebase: null,
  digitalocean: deployToDigitalOcean,
  'github-pages': deployToGithubPages,
};
const POLLERS = {
  vercel: pollVercel,
  netlify: pollNetlify,
  codebase: pollCodebase,
  digitalocean: pollDigitalOcean,
  'github-pages': pollGithubPages,
};

const deployRateLimit = rateLimit({
  family: 'v1.deploys',
  identifier: (req) => ({ key: `u:${req.userId || 'api-key'}`, tier: 'free' }),
});

// Publishing, rolling back and unpublishing do real work (builds, uploads,
// DNS-free repointing); bound them per account and plan, after the key is known.
export const DEPLOY_CREATE_LIMITS = {
  anon:    { capacity: 2,  refillPerSec: 2 / 60 },
  free:    { capacity: 5,  refillPerSec: 5 / 60 },
  starter: { capacity: 10, refillPerSec: 10 / 60 },
  builder: { capacity: 20, refillPerSec: 20 / 60 },
  pro:     { capacity: -1, refillPerSec: -1 },
};
const limitDeployMutation = rateLimit({
  family: 'deploys.create',
  identifier: deriveBuildCreationIdentity,
  limits: DEPLOY_CREATE_LIMITS,
});

function mapDeployError(err, res) {
  const known = deployErrorResponse(err);
  if (known) return res.status(known.status).json(known.body);
  log.error('v1 deploy failed', { error: err.message });
  return res.status(502).json({ error: err.message });
}

async function getDeploymentForPoll(deployId) {
  const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  if (!mod?.internal?.deploy?.getDeploymentByDeployId) {
    throw new Error('Convex deploy API unavailable');
  }
  return convexQuery(mod.internal.deploy.getDeploymentByDeployId, { deployId });
}

function callerOwnsProject(project, req) {
  if (!project) return false;
  if (req.apiKey?.scopes?.includes('admin:*')) return true;
  return project.userId === req.userId;
}

function callerOwnsDeployment(row, provider, req) {
  if (!row || row.provider !== provider) return false;
  if (req.apiKey?.scopes?.includes('admin:*')) return true;
  return row.userId === req.userId;
}

router.post('/api/v1/deploys', requireApiKey({ scopes: ['deploys:write'] }), limitDeployMutation, async (req, res) => {
  const { projectId, provider, name, target } = req.body || {};
  if (!projectId || !provider) return res.status(400).json({ error: 'projectId and provider required' });

  if (!Object.hasOwn(CREATORS, provider)) return res.status(400).json({ error: `Unknown provider: ${provider}` });
  const creator = CREATORS[provider];

  let prepared = null;
  try {
    const project = await projectService.getProject(projectId);
    if (!callerOwnsProject(project, req)) return res.status(404).json({ error: 'Project not found' });
    const projectDir = project.path || project.projectDir;
    if (!projectDir) return res.status(404).json({ error: 'Project files not found' });

    // The same paid-plan gate and launch checklist as the browser route.
    const refusal = await publishEntitlementRefusal(req.userId);
    if (refusal) return res.status(refusal.status).json(refusal.body);
    if (provider === 'codebase') {
      const started = await startCodebasePublish({
        userId: req.userId, projectId, project, projectDir, name, pollBase: '/api/v1/deploys/codebase',
      });
      return res.status(started.status).json(started.body);
    }
    prepared = await preparePublish({ provider, project, projectId, projectDir });
    if (prepared.refusal) return res.status(prepared.refusal.status).json(prepared.refusal.body);

    const result = await creator({
      userId: req.userId,
      projectId,
      projectDir: prepared.publishDir,
      ...(prepared.exactRoot ? { exactRoot: true } : {}),
      name,
      target,
      project,
    });
    res.json(result);
  } catch (err) {
    mapDeployError(err, res);
  } finally {
    await prepared?.cleanup?.();
  }
});

router.get('/api/v1/deploys/:provider/:deployId', requireApiKey({ scopes: ['deploys:read'] }), deployRateLimit, async (req, res) => {
  const { provider, deployId } = req.params;
  const poller = POLLERS[provider];
  if (!poller) return res.status(400).json({ error: `Unknown provider: ${provider}` });

  try {
    const row = await getDeploymentForPoll(deployId);
    if (!callerOwnsDeployment(row, provider, req)) {
      return res.status(404).json({ error: 'Deployment not found' });
    }
    const status = await poller({ userId: req.userId, deployId });
    res.json(status);
  } catch (err) {
    if (err.message === 'Convex deploy API unavailable') {
      return res.status(503).json({ error: 'ownership check unavailable' });
    }
    mapDeployError(err, res);
  }
});

// ─── Codebase-hosted site controls ──────────────────────────────────
function isAdminKey(req) {
  return Boolean(req.apiKey?.scopes?.includes('admin:*'));
}

function siteError(err, res) {
  if (err.status === 404) return res.status(404).json({ error: err.message, code: err.code });
  return mapDeployError(err, res);
}

router.get('/api/v1/projects/:projectId/deploys', requireApiKey({ scopes: ['deploys:read'] }), deployRateLimit, async (req, res) => {
  const limit = Math.min(Math.max(Number.parseInt(String(req.query.limit ?? '20'), 10) || 20, 1), 50);
  try {
    const deploys = await listProjectDeploys({ userId: req.userId, projectId: req.params.projectId, limit, isAdmin: isAdminKey(req) });
    res.json({ deploys });
  } catch (err) {
    siteError(err, res);
  }
});

router.post('/api/v1/deploys/:deployId/rollback', requireApiKey({ scopes: ['deploys:write'] }), limitDeployMutation, async (req, res) => {
  try {
    res.json(await rollbackDeploy({ userId: req.userId, deployId: req.params.deployId, isAdmin: isAdminKey(req) }));
  } catch (err) {
    siteError(err, res);
  }
});

router.delete('/api/v1/projects/:projectId/site', requireApiKey({ scopes: ['deploys:write'] }), limitDeployMutation, async (req, res) => {
  try {
    res.json(await unpublishSite({ userId: req.userId, projectId: req.params.projectId, isAdmin: isAdminKey(req) }));
  } catch (err) {
    siteError(err, res);
  }
});

export default router;
