/**
 * Owner controls for a Codebase-hosted site after it is published: the deploy
 * history, rollback to an earlier deploy, and unpublish. Shared by the
 * browser routes (routes/deploy.js) and the API routes (routes/v1/deploys.js).
 *
 * Every deploy is an immutable `sites/<projectId>/<deployId>` artifact and the
 * project's auto domain row points at one of them, so rollback and unpublish
 * only move that pointer; no files are copied or deleted here.
 *
 * Failures are thrown as errors carrying `status` and `code` for the routes.
 */
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { env } from '../lib/env.js';
import { createLogger } from '../lib/logger.js';
import { projectService } from './projectService.js';
import { publishedArtifactExists } from './cdnPublishService.js';
import { publishedSiteHostname } from './publishedSiteHostname.js';
import { INTERRUPTED_MESSAGE, isInterruptedRow } from './codebaseDeployStatus.js';

const log = createLogger('CodebaseSite');

async function convexInternal() {
  return (await import('../../convex/_generated/api.js')).internal;
}

function failure(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

/** The project when the caller owns it (or is an admin key); 404 otherwise. */
async function ownedProject(projectId, userId, isAdmin) {
  const project = projectId ? await projectService.getProject(projectId) : null;
  if (!project || (!isAdmin && project.userId !== userId)) {
    throw failure(404, 'PROJECT_NOT_FOUND', 'Project not found');
  }
  return project;
}

/**
 * Deploy history, newest first, with the live Codebase deploy flagged. A
 * publish still building reads `building`; one past the stale window reads as
 * an `interrupted` error, as its status poll does.
 */
export async function listProjectDeploys({ userId, projectId, limit = 20, isAdmin = false }) {
  await ownedProject(projectId, userId, isAdmin);
  const rows = await convexQuery((await convexInternal()).deploy.listDeployments, { projectId, limit });
  const now = Date.now();
  return (rows || []).map((row) => {
    const interrupted = isInterruptedRow(row, now);
    const out = {
      deployId: row.deployId,
      provider: row.provider,
      status: interrupted ? 'error' : row.status,
      url: row.url,
      error: interrupted ? INTERRUPTED_MESSAGE : row.error,
      code: interrupted ? 'interrupted' : row.errorCode,
      createdAt: row.createdAt,
      completedAt: row.completedAt,
      live: Boolean(row.live),
      fileCount: row.fileCount,
      totalBytes: row.totalBytes,
      rolledBackFrom: row.rolledBackFrom,
    };
    return Object.fromEntries(Object.entries(out).filter(([, value]) => value !== undefined));
  });
}

/**
 * Point the project's site back at an earlier Codebase deploy of the same
 * project whose files still exist, and record that as a new deploy.
 */
export async function rollbackDeploy({ userId, deployId, isAdmin = false }) {
  if (!env.PUBLISHED_SITES_ENABLED) {
    throw failure(503, 'NOT_CONFIGURED', 'Codebase hosting is not enabled.');
  }
  const internal = await convexInternal();
  const row = await convexQuery(internal.deploy.getDeploymentByDeployId, { deployId });
  if (!row || (!isAdmin && row.userId !== userId)) {
    throw failure(404, 'DEPLOY_NOT_FOUND', 'Deployment not found');
  }
  if (row.provider !== 'codebase') {
    throw failure(400, 'ROLLBACK_UNSUPPORTED', 'Only Codebase-hosted deploys can be rolled back here.');
  }
  if (row.status !== 'ready' || !row.cdnPrefix) {
    throw failure(409, 'ROLLBACK_UNAVAILABLE', 'That deploy did not finish, so there is nothing to roll back to.');
  }
  if (!String(row.cdnPrefix).startsWith(`sites/${row.projectId}/`)) {
    throw failure(409, 'ROLLBACK_UNAVAILABLE', 'That deploy does not belong to this project\'s site.');
  }
  // Ownership follows the project, not the row: a transferred project's
  // former owner cannot move its site.
  const project = await ownedProject(row.projectId, userId, isAdmin);
  if (!(await publishedArtifactExists(row.cdnPrefix))) {
    throw failure(409, 'ARTIFACT_PRUNED', 'That deploy\'s files have been removed by retention; publish again instead.');
  }

  const hostname = publishedSiteHostname(row.projectId);
  try {
    await convexMutation(internal.projectDomains.registerAuto, {
      projectId: row.projectId,
      userId: project.userId,
      hostname,
      cdnPrefix: row.cdnPrefix,
    });
  } catch (err) {
    if (/taken down/.test(err.message || '')) {
      throw failure(409, 'SITE_SUSPENDED', 'This site has been taken down and cannot be republished.');
    }
    throw err;
  }

  const url = `https://${hostname}`;
  const rollbackId = `cb-${row.projectId}-${Date.now()}`;
  try {
    await convexMutation(internal.deploy.recordDeployment, {
      projectId: row.projectId,
      userId: project.userId,
      provider: 'codebase',
      deployId: rollbackId,
      status: 'ready',
      url,
      cdnPrefix: row.cdnPrefix,
      fileCount: row.fileCount,
      totalBytes: row.totalBytes,
      rolledBackFrom: row.deployId,
    });
  } catch (err) {
    log.warn('Recording the rollback failed; the site already serves it', { deployId, error: err.message });
  }
  log.info('Rolled back Codebase site', { projectId: row.projectId, to: row.deployId, deployId: rollbackId });
  return { deployId: rollbackId, provider: 'codebase', status: 'ready', url, rolledBackFrom: row.deployId };
}

/**
 * Take the owner's hosted site offline. The edge 404s; the files stay so a
 * rollback or a new publish brings it back. Gallery listing is separate.
 */
export async function unpublishSite({ userId, projectId, isAdmin = false }) {
  await ownedProject(projectId, userId, isAdmin);
  const result = await convexMutation((await convexInternal()).projectDomains.unpublishAuto, { projectId });
  return { projectId, unpublished: Boolean(result?.unpublished) };
}
