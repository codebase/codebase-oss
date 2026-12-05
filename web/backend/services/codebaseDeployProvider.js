/**
 * Codebase Deploy Provider (Q-20)
 *
 * First-party deploy target: uploads dist/ to CDN (Backblaze B2),
 * registers an auto-subdomain via Cloudflare, and records the domain
 * binding in Convex. Follows the same creator/poller interface as
 * deployToVercel and deployToNetlify.
 *
 * There is no remote build step: the publish gate builds the project
 * locally and this uploads the output. The routes run both in a background
 * job (services/codebasePublishJobs.js) and answer 202 straight away.
 *
 * A Base app also gets its Farcaster domain manifest here: the manifest is
 * bound to the hostname, so it is generated for `<projectId>.codebase.guru`
 * at publish time (with the owner's stored account association when they
 * have signed one) and uploaded next to the static export.
 */
import path from 'path';
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { publishToCdn, publishOgImageToCdn, isCdnConfigured, pruneProjectSiteDeploys } from './cdnPublishService.js';
import {
  buildFarcasterManifest,
  manifestFile,
  manifestUrlFor,
  prepareMiniAppImages,
  usableAccountAssociation,
} from './farcasterManifest.js';
import { buildBaseListing } from './baseListing.js';
import { publishedSiteHostname } from './publishedSiteHostname.js';
import { isBaseScaffold } from './scaffoldResolver.js';
import { createLogger } from '../lib/logger.js';
import { env } from '../lib/env.js';
import { updateCodebaseDeployment } from './codebaseDeployStatus.js';

export { pollCodebase } from './codebaseDeployStatus.js';

const log = createLogger('CodebaseDeploy');

async function convexInternal() {
  return (await import('../../convex/_generated/api.js')).internal;
}

/**
 * The Farcaster manifest and the images it points at, for a Base app build.
 * Returns null for every other project. Failures here never block the
 * publish: the site is still live without a manifest.
 */
async function miniAppPublishFiles({ project, projectId, projectDir, hostname, name, ogImageUrl }) {
  const scaffoldId = project?.scaffoldId || project?.metadata?.scaffoldId;
  if (!isBaseScaffold(scaffoldId)) return null;
  try {
    const recipe = project?.recipe ?? project?.metadata?.recipe ?? null;
    const images = await prepareMiniAppImages({ outDir: path.join(projectDir, 'out'), hostname, name });
    let stored = null;
    try {
      const row = await convexQuery((await convexInternal()).projects.getInternal, { projectId });
      stored = row?.farcasterAccountAssociation || null;
    } catch (err) {
      log.warn('Farcaster association lookup failed; publishing an unsigned manifest', { projectId, error: err.message });
    }
    const accountAssociation = usableAccountAssociation(stored, hostname);
    if (stored && !accountAssociation) {
      log.warn('Stored Farcaster association is not for this domain; publishing an unsigned manifest', { projectId, hostname });
    }
    const manifest = buildFarcasterManifest({
      hostname,
      name,
      description: project?.description || project?.originalPrompt || project?.metadata?.originalPrompt || '',
      recipe,
      iconUrl: images.iconUrl,
      splashImageUrl: images.splashImageUrl,
      embedImageUrl: images.embedImageUrl,
      ogImageUrl,
      accountAssociation,
    });
    return {
      extraFiles: [...images.extraFiles, manifestFile(manifest)],
      farcaster: { manifestUrl: manifestUrlFor(hostname), domain: hostname, signed: Boolean(accountAssociation) },
      iconUrl: images.iconUrl,
    };
  } catch (err) {
    log.warn('Farcaster manifest generation failed (non-fatal)', { projectId, error: err.message });
    return null;
  }
}

/**
 * The refusals Codebase hosting itself can give before any work: hosting off,
 * or the site taken down. Throws errors carrying `code` (and `status`).
 */
export async function precheckCodebaseHosting(projectId) {
  if (!env.PUBLISHED_SITES_ENABLED) {
    const err = new Error('Codebase hosting is not enabled. Configure the isolated wildcard site origin before publishing.');
    err.code = 'NOT_CONFIGURED';
    throw err;
  }
  await refuseSuspendedSite(publishedSiteHostname(projectId));
}

/**
 * Deploy a project to Codebase hosting.
 *
 * @param {object} args
 * @param {string} args.userId
 * @param {string} args.projectId
 * @param {string} args.projectDir — absolute path to project on disk
 * @param {string} [args.name] — project name (used for logging)
 * @param {object} [args.project] — project metadata (scaffoldId, recipe, prompt) for the manifest
 * @param {boolean} [args.exactRoot] — projectDir is the staged site root (publish gate output)
 * @param {string} [args.deployId] — an already recorded `building` row to finish
 *   (the background publish job); without it the deploy is recorded here, and
 *   with it a failure is left for the caller to record
 * @returns {{ deployId: string, url: string, status: string }}
 */
export async function deployToCodebase({ userId, projectId, projectDir, name, project = null, exactRoot = false, deployId: recordedDeployId = null }) {
  const deployId = recordedDeployId || `cb-${projectId}-${Date.now()}`;
  const hostname = publishedSiteHostname(projectId);

  await precheckCodebaseHosting(projectId);

  let result;
  try {
    result = await publishArtifact({ userId, projectId, projectDir, name, project, deployId, hostname, exactRoot });
  } catch (err) {
    if (!recordedDeployId) {
      await recordCodebaseDeployment({
        projectId, userId, deployId, status: 'error', error: String(err.message || 'Publish failed').slice(0, 500),
      });
    }
    throw err;
  }
  const artifact = {
    status: 'ready',
    url: result.url,
    cdnPrefix: result.cdnPrefix,
    fileCount: result.fileCount,
    totalBytes: result.totalBytes,
  };
  if (recordedDeployId) {
    await finishRecordedDeployment({ deployId, ...artifact, detail: readyDetail(result) });
  } else {
    await recordCodebaseDeployment({ projectId, userId, deployId, ...artifact });
  }
  await pruneOldDeploys(projectId, result.cdnPrefix);
  return result;
}

/** The parts of a publish result a later status poll hands back. */
function readyDetail(result) {
  const detail = { hostname: result.hostname, ogImageUrl: result.ogImageUrl || undefined, farcaster: result.farcaster, listing: result.listing };
  return JSON.stringify(detail);
}

/**
 * Mark the background publish's row ready. The site is already live, so a
 * failed write is retried once and then only logged; the row would read as
 * interrupted after the stale window.
 */
async function finishRecordedDeployment(fields) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await updateCodebaseDeployment(fields);
      return;
    } catch (err) {
      log.warn('Finishing the Codebase deployment row failed', { deployId: fields.deployId, attempt, error: err.message });
    }
  }
}

/** Deploys kept for rollback besides the live one. */
export const RETAINED_ROLLBACK_DEPLOYS = 10;

/**
 * Keep the live artifact and the last ten ready ones; delete older deploys of
 * this project. Best effort, and skipped whenever the history cannot be read
 * (a guess at the keep set could delete a rollback target).
 */
async function pruneOldDeploys(projectId, livePrefix) {
  let history;
  try {
    history = await convexQuery((await convexInternal()).deploy.listDeployments, { projectId, limit: 50 });
  } catch (err) {
    log.warn('Deploy retention skipped: history unavailable', { projectId, error: err.message });
    return;
  }
  const keep = new Set([livePrefix]);
  const recent = (history || [])
    .filter((row) => row.provider === 'codebase' && row.status === 'ready' && row.cdnPrefix && row.cdnPrefix !== livePrefix);
  for (const row of recent) {
    if (keep.size > RETAINED_ROLLBACK_DEPLOYS) break;
    keep.add(row.cdnPrefix);
  }
  try {
    await pruneProjectSiteDeploys({ projectId, keepPrefixes: [...keep] });
  } catch (err) {
    log.warn('Deploy retention failed (non-fatal)', { projectId, error: err.message });
  }
}

/**
 * A takedown suspends the domain row; refuse before uploading rather than
 * leave an orphan artifact behind a refused domain update.
 */
async function refuseSuspendedSite(hostname) {
  let domain = null;
  try {
    domain = await convexQuery((await convexInternal()).projectDomains.getByHostname, { hostname });
  } catch (err) {
    log.warn('Suspension pre-check failed; registerAuto still enforces it', { hostname, error: err.message });
  }
  if (domain?.suspendedAt) {
    const err = new Error('This site has been taken down and cannot be republished. Contact support if you believe this is a mistake.');
    err.code = 'SITE_SUSPENDED';
    err.status = 409;
    throw err;
  }
}

/**
 * The deployment history row for a publish. Best effort: the site is live
 * (or the error already surfaced) whether or not Convex records it.
 */
async function recordCodebaseDeployment(row) {
  try {
    await convexMutation((await convexInternal()).deploy.recordDeployment, { provider: 'codebase', ...row });
  } catch (err) {
    log.warn('Recording the Codebase deployment failed', { deployId: row.deployId, error: err.message });
  }
}

async function publishArtifact({ userId, projectId, projectDir, name, project, deployId, hostname, exactRoot }) {
  let cdnPrefix = null;
  let fileCount = 0;
  let totalBytes = 0;
  let ogImageUrl = null;
  let farcaster = null;
  let listing = null;
  const scaffoldId = project?.scaffoldId || project?.metadata?.scaffoldId;
  const displayName = name || project?.name || projectId;

  // 1. Generate social art before the site upload so missing OG/Twitter tags
  // can reference it in the HTML artifact itself.
  if (isCdnConfigured()) {
    try {
      const og = await publishOgImageToCdn({
        projectId,
        title: name || projectId,
        description: hostname,
        versionId: deployId,
      });
      ogImageUrl = og.publicUrl;
      log.info('CDN OG image publish complete', { projectId, deployId, key: og.key });
    } catch (err) {
      log.warn('CDN OG image publish failed (non-fatal)', { projectId, deployId, error: err.message });
    }
    const miniApp = await miniAppPublishFiles({ project, projectId, projectDir, hostname, name: displayName, ogImageUrl });
    farcaster = miniApp?.farcaster || null;
    // The Base.dev form, pre-filled. Built even when the manifest step failed
    // (then without an icon URL) so the owner can still register the app.
    if (isBaseScaffold(scaffoldId)) {
      listing = buildBaseListing({
        hostname,
        name: displayName,
        description: project?.description || project?.originalPrompt || project?.metadata?.originalPrompt || '',
        recipe: project?.recipe ?? project?.metadata?.recipe ?? null,
        iconUrl: miniApp?.iconUrl || null,
        ogImageUrl,
      });
    }
    const result = await publishToCdn(projectDir, projectId, deployId, {
      socialMetadata: {
        title: name || projectId,
        description: `Live at ${hostname}`,
        imageUrl: ogImageUrl,
        url: `https://${hostname}`,
      },
      ...(miniApp ? { extraFiles: miniApp.extraFiles } : {}),
      ...(exactRoot ? { exactRoot: true } : {}),
    });
    cdnPrefix = result.prefix;
    fileCount = result.fileCount ?? 0;
    totalBytes = result.totalBytes ?? 0;
    log.info('CDN publish complete', { projectId, deployId, fileCount: result.fileCount, farcasterManifest: Boolean(farcaster) });
  } else {
    log.info('CDN not configured — skipping file upload (domain-only mode)', { projectId });
  }

  // Fail loud: a codebase deploy is only "ready" if files actually uploaded.
  // PUBLISHED_SITES_ENABLED is the operator's assertion that the wildcard edge
  // and TLS route are live; individual publishes never depend on a DNS API call.
  if (!cdnPrefix) {
    const err = new Error('Codebase hosting is not configured (no CDN to publish to). Set CDN_S3_* or deploy to Vercel/Netlify instead.');
    err.code = 'NOT_CONFIGURED';
    throw err;
  }

  // 2. Register the domain-to-artifact binding. The wildcard edge uses this
  // mapping to resolve the stable hostname to the newest immutable artifact.
  let domainRegistered = false;
  try {
    const internal = await convexInternal();
    await convexMutation(internal.projectDomains.registerAuto, {
      projectId,
      userId,
      hostname,
      cdnPrefix,
    });
    domainRegistered = true;
  } catch (err) {
    log.warn('Convex domain registration failed', { error: err.message });
    if (/taken down/.test(err.message || '')) {
      const suspended = new Error('This site has been taken down and cannot be republished. Contact support if you believe this is a mistake.');
      suspended.code = 'SITE_SUSPENDED';
      suspended.status = 409;
      throw suspended;
    }
  }

  if (!domainRegistered) {
    const err = new Error('Stable Codebase hosting could not be registered. Retry the deploy or use Vercel/Netlify.');
    err.code = 'DOMAIN_REGISTRATION_FAILED';
    throw err;
  }

  const url = `https://${hostname}`;

  return {
    deployId,
    url,
    status: 'ready', // codebase deploys are instant
    provider: 'codebase',
    hostname,
    cdnPrefix,
    fileCount,
    totalBytes,
    ogImageUrl,
    ...(farcaster ? { farcaster } : {}),
    ...(listing ? { listing } : {}),
  };
}
