/**
 * Deploy API — create + poll (Q-8).
 *
 * POST /api/deploy/:provider        — create a deployment from a project
 *                                      (codebase: 202 `building`, finished in the background)
 * GET  /api/deploy/:provider/:id    — poll the provider for current status
 *
 * Auth: user is passed via body.userId (v1) or req.user (later). Callers
 * must hold a Convex deployConnection for the provider or the route
 * returns 409.
 */
import { Router } from 'express';
import {
  deployToVercel, deployToNetlify, pollVercel, pollNetlify, updateDeploymentStatus,
} from '../services/deployService.js';
import { pollCodebase } from '../services/codebaseDeployProvider.js';
import { startCodebasePublish } from '../services/codebasePublishJobs.js';
import { convexQuery } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireSignInAfterFirstBuild } from '../middleware/requireSignInAfterFirstBuild.js';
import { requireAuthOrSession, requireScope } from './oauth.js';
import { preparePublish, publishEntitlementRefusal } from '../services/publishGate.js';
import { deployErrorResponse } from '../services/deployErrors.js';
import { rollbackDeploy, unpublishSite } from '../services/codebaseSiteService.js';
import {
  clearFarcasterAssociation,
  farcasterAssociationStatus,
  setFarcasterAssociation,
} from '../services/farcasterAssociationService.js';
import { builderCodeStatus, clearBuilderCode, setBuilderCode } from '../services/builderCodeService.js';

const router = Router();
const log = createLogger('DeployAPI');

// No router-level express.json: app.js already parses every non-webhook path.
// A global parser here re-parsed the Stripe webhook body (this router mounts at
// root, before billing) and broke signature verification. Rely on app.js.

// Codebase publishes run in the background (startCodebasePublish).
const CREATORS = {
  vercel: deployToVercel,
  netlify: deployToNetlify,
  codebase: null,
};

const POLLERS = {
  vercel: pollVercel,
  netlify: pollNetlify,
  codebase: pollCodebase,
};

// ─── Create a deployment ───────────────────────────────────────────
// POST /api/deploy/:provider  { projectId, projectDir?, name? }
// projectDir is resolved from projectId via projectService when omitted
// so the frontend does not need to know filesystem paths.
router.post(['/api/deploy/:provider', '/deploy/:provider'], requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }), requireSignInAfterFirstBuild({ action: 'deploy' }), async (req, res) => {
  const { provider } = req.params;
  if (!Object.hasOwn(CREATORS, provider)) return res.status(404).json({ error: 'unknown provider' });
  const creator = CREATORS[provider];

  const userId = req.auth.sub;
  const { projectId, name } = req.body || {};
  if (!projectId) {
    return res.status(400).json({ error: 'projectId is required' });
  }

  // Resolve the project. We need this both for projectDir AND for the
  // ownership check — earlier the route accepted body.userId with no
  // authentication AND no project-ownership check, so any caller could
  // deploy another user's project under their own identity.
  let projectOwner = null;
  let project = null;
  let projectDir = null;
  try {
    const { projectService } = await import('../services/projectService.js');
    project = await projectService.getProject(projectId);
    if (project) {
      projectDir = project.projectDir || project.path || null;
      projectOwner = project.userId || null;
    }
  } catch (e) {
    log.debug('projectDir resolution failed', { error: e.message });
  }
  if (!projectDir) {
    return res.status(404).json({ error: 'project not found' });
  }
  if (!projectOwner || projectOwner !== userId) {
    return res.status(403).json({ error: 'Not your project' });
  }

  let prepared = null;
  try {
    const refusal = await publishEntitlementRefusal(userId);
    if (refusal) return res.status(refusal.status).json(refusal.body);

    if (provider === 'codebase') {
      const started = await startCodebasePublish({
        userId, projectId, project, projectDir, name, pollBase: '/api/deploy/codebase',
      });
      return res.status(started.status).json(started.body);
    }

    prepared = await preparePublish({ provider, project, projectId, projectDir });
    if (prepared.refusal) return res.status(prepared.refusal.status).json(prepared.refusal.body);

    const result = await creator({
      userId,
      projectId,
      projectDir: prepared.publishDir,
      ...(prepared.exactRoot ? { exactRoot: true } : {}),
      name,
      project,
    });
    return res.status(202).json(result);
  } catch (err) {
    const known = deployErrorResponse(err);
    if (known) return res.status(known.status).json(known.body);
    log.warn(`Deploy to ${provider} failed`, { error: err.message, projectId });
    return res.status(502).json({ error: err.message });
  } finally {
    await prepared?.cleanup?.();
  }
});

// ─── Poll a deployment's status ────────────────────────────────────
// GET /api/deploy/:provider/:deployId?userId=<id>
//
// Ownership-gated: the caller's userId must match the `userId` recorded
// on the deployment row at creation. Without this check, any authenticated
// caller could poll another user's deployId using their own userId —
// Vercel/Netlify would 404 since the token doesn't own the deploy, but
// that still leaks existence and burns the victim's Convex row via
// updateDeploymentStatus. Returns 404 on mismatch to avoid enumeration.
router.get(
  ['/api/deploy/:provider/:deployId', '/deploy/:provider/:deployId'],
  requireAuthOrSession,
  rateLimit({ family: 'deploy.poll' }),
  requireSignInAfterFirstBuild({ action: 'view deployment status' }),
  async (req, res) => {
    const { provider, deployId } = req.params;
    const poller = POLLERS[provider];
    if (!poller) return res.status(404).json({ error: 'unknown provider' });

    const userId = req.auth.sub;
    if (!userId) return res.status(400).json({ error: 'userId is required' });

    // Ownership gate. Convex is the source of truth — row is written by
    // recordDeployment at creation time. If Convex is unreachable we fail
    // closed: can't verify ownership → don't proxy to the provider.
    try {
      // Literal specifier so test harnesses can vi.mock this dynamic import.
      const { internal } = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      const row = await convexQuery(internal.deploy.getDeploymentByDeployId, { deployId });
      if (!row) return res.status(404).json({ error: 'deployment not found' });
      if (row.userId !== userId) {
        // Same 404 shape as the missing-row branch to avoid leaking
        // whether the deployId exists under a different owner.
        return res.status(404).json({ error: 'deployment not found' });
      }
      if (row.provider !== provider) {
        return res.status(404).json({ error: 'deployment not found' });
      }
    } catch (err) {
      log.warn('Ownership check failed', { error: err.message, deployId });
      return res.status(503).json({ error: 'ownership check unavailable' });
    }

    try {
      const snapshot = await poller({ userId, deployId });
      // A Codebase row is written by its publish job; echoing a poll back
      // could overwrite a result that landed between the read and the write.
      if (provider === 'codebase') return res.json(snapshot);
      // Best-effort persistence — if Convex is down, the snapshot is still
      // returned to the client so the UI keeps updating.
      updateDeploymentStatus({
        deployId,
        status: snapshot.status,
        url: snapshot.url || undefined,
        error: snapshot.error || undefined,
      }).catch((e) => log.debug('updateDeploymentStatus failed', { error: e.message }));
      return res.json(snapshot);
    } catch (err) {
      if (err.code === 'NOT_CONNECTED') {
        return res.status(409).json({ error: err.message, reconnect: true });
      }
      log.warn(`Poll ${provider} failed`, { error: err.message, deployId });
      return res.status(502).json({ error: err.message });
    }
  },
);

// ─── Farcaster manifest signing for a published Base app ───────────
// The manifest Codebase publishes at <projectId>.codebase.guru is complete
// except for the accountAssociation, which only the owner can sign with
// their Farcaster account. These routes read the state, store a pasted
// association (validated against the published domain) and clear it; each
// write rewrites the live manifest only, never the site.
const FARCASTER_PATHS = ['/api/deploy/codebase/:projectId/farcaster', '/deploy/codebase/:projectId/farcaster'];

/** Resolve the project for an owner-only route; answers 404 for anything else. */
async function ownedProject(req, res) {
  const { projectId } = req.params;
  if (!projectId) {
    res.status(400).json({ error: 'projectId is required' });
    return null;
  }
  try {
    const { projectService } = await import('../services/projectService.js');
    const project = await projectService.getProject(projectId);
    if (project?.userId && project.userId === req.auth.sub) return project;
  } catch (e) {
    log.debug('project resolution failed', { projectId, error: e.message });
  }
  res.status(404).json({ error: 'project not found' });
  return null;
}

router.get(FARCASTER_PATHS, requireAuthOrSession, requireScope('projects'), rateLimit({ family: 'deploy.poll' }), async (req, res) => {
  const project = await ownedProject(req, res);
  if (!project) return;
  try {
    return res.json(await farcasterAssociationStatus({ projectId: req.params.projectId }));
  } catch (err) {
    log.warn('Farcaster status failed', { projectId: req.params.projectId, error: err.message });
    return res.status(502).json({ error: 'Could not read the Farcaster manifest state. Retry shortly.' });
  }
});

router.put(FARCASTER_PATHS, requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }), async (req, res) => {
  const project = await ownedProject(req, res);
  if (!project) return;
  const body = req.body || {};
  const association = body.accountAssociation && typeof body.accountAssociation === 'object' ? body.accountAssociation : body;
  try {
    const result = await setFarcasterAssociation({ projectId: req.params.projectId, userId: req.auth.sub, association });
    return res.status(result.status).json(result.body);
  } catch (err) {
    log.warn('Farcaster association save failed', { projectId: req.params.projectId, error: err.message });
    return res.status(502).json({ error: 'The association could not be saved. Retry shortly.' });
  }
});

router.delete(FARCASTER_PATHS, requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }), async (req, res) => {
  const project = await ownedProject(req, res);
  if (!project) return;
  try {
    const result = await clearFarcasterAssociation({ projectId: req.params.projectId, userId: req.auth.sub });
    return res.status(result.status).json(result.body);
  } catch (err) {
    log.warn('Farcaster association clear failed', { projectId: req.params.projectId, error: err.message });
    return res.status(502).json({ error: 'The association could not be cleared. Retry shortly.' });
  }
});

// ─── The owner's Base builder code ──────────────────────────────────
// Stored on the project and injected as NEXT_PUBLIC_BUILDER_CODE into the
// next production build, next to the platform code, so the app's
// transactions carry the owner's ERC-8021 attribution. Owner-only, like the
// Farcaster routes above; a change never rewrites the live site.
const BUILDER_CODE_PATHS = ['/api/deploy/codebase/:projectId/builder-code', '/deploy/codebase/:projectId/builder-code'];

router.get(BUILDER_CODE_PATHS, requireAuthOrSession, requireScope('projects'), rateLimit({ family: 'deploy.poll' }), async (req, res) => {
  const project = await ownedProject(req, res);
  if (!project) return;
  try {
    return res.json(await builderCodeStatus({ projectId: req.params.projectId }));
  } catch (err) {
    log.warn('Builder code status failed', { projectId: req.params.projectId, error: err.message });
    return res.status(502).json({ error: 'Could not read the builder code. Retry shortly.' });
  }
});

router.put(BUILDER_CODE_PATHS, requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }), async (req, res) => {
  const project = await ownedProject(req, res);
  if (!project) return;
  try {
    const result = await setBuilderCode({ projectId: req.params.projectId, userId: req.auth.sub, builderCode: req.body?.builderCode });
    return res.status(result.status).json(result.body);
  } catch (err) {
    log.warn('Builder code save failed', { projectId: req.params.projectId, error: err.message });
    return res.status(502).json({ error: 'The builder code could not be saved. Retry shortly.' });
  }
});

router.delete(BUILDER_CODE_PATHS, requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }), async (req, res) => {
  const project = await ownedProject(req, res);
  if (!project) return;
  try {
    const result = await clearBuilderCode({ projectId: req.params.projectId, userId: req.auth.sub });
    return res.status(result.status).json(result.body);
  } catch (err) {
    log.warn('Builder code clear failed', { projectId: req.params.projectId, error: err.message });
    return res.status(502).json({ error: 'The builder code could not be cleared. Retry shortly.' });
  }
});

// ─── Codebase-hosted site: rollback and unpublish ───────────────────
// Rollback re-points the site at an earlier deploy's files; unpublish takes
// the site offline but keeps the files. Gallery listing is separate.
function siteControlError(err, res, label) {
  if (err.status === 404) return res.status(404).json({ error: err.message, code: err.code });
  const known = deployErrorResponse(err);
  if (known) return res.status(known.status).json(known.body);
  log.warn(`${label} failed`, { error: err.message });
  return res.status(502).json({ error: `${label} failed. Retry shortly.` });
}

router.post(
  ['/api/deploy/codebase/deploys/:deployId/rollback', '/deploy/codebase/deploys/:deployId/rollback'],
  requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }),
  async (req, res) => {
    try {
      return res.json(await rollbackDeploy({ userId: req.auth.sub, deployId: req.params.deployId }));
    } catch (err) {
      return siteControlError(err, res, 'Rollback');
    }
  },
);

router.delete(
  ['/api/deploy/codebase/:projectId/site', '/deploy/codebase/:projectId/site'],
  requireAuthOrSession, requireScope('projects', 'deploys:write'), rateLimit({ family: 'deploy.create' }),
  async (req, res) => {
    try {
      return res.json(await unpublishSite({ userId: req.auth.sub, projectId: req.params.projectId }));
    } catch (err) {
      return siteControlError(err, res, 'Unpublish');
    }
  },
);

export default router;
