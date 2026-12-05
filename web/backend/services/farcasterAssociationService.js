/**
 * The owner's Farcaster account association for a published Base app: read
 * its state, store or clear it, and re-publish the manifest only.
 *
 * Signing is a human step we guide but cannot perform: the owner opens
 * Farcaster's manifest tool, enters the site's domain, signs with their own
 * Farcaster account and pastes the three parts here. The parts are checked
 * against the published hostname (publishedSiteHostname) before they are
 * stored; then the manifest that is already live at the domain's current
 * CDN prefix is rewritten with the association in place, so no rebuild and
 * no re-upload of the site is needed. A site published before the manifest
 * existed has nothing to rewrite and reports `needsPublish`.
 */
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { putPublishedSiteFile, readPublishedSiteObject } from './cdnPublishService.js';
import {
  FARCASTER_MANIFEST_PATH,
  FARCASTER_MANIFEST_TOOL_URL,
  manifestUrlFor,
  validateAccountAssociation,
} from './farcasterManifest.js';
import { publishedSiteHostname } from './publishedSiteHostname.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('FarcasterAssociation');

async function convexInternal() {
  return (await import('../../convex/_generated/api.js')).internal;
}

function isMissingObject(error) {
  return error?.name === 'NoSuchKey' || error?.name === 'NotFound' || error?.$metadata?.httpStatusCode === 404;
}

/** The live domain binding for this project's published hostname, or null. */
async function liveBinding(projectId, hostname) {
  const internal = await convexInternal();
  const domains = await convexQuery(internal.projectDomains.listByProject, { projectId });
  return (domains || []).find((row) => String(row.hostname).toLowerCase() === hostname && row.cdnPrefix) || null;
}

/**
 * Rewrite the published manifest's accountAssociation in place.
 * @returns {Promise<{ republished: boolean, needsPublish: boolean }>}
 */
async function republishManifest({ projectId, hostname, association }) {
  const binding = await liveBinding(projectId, hostname);
  if (!binding) return { republished: false, needsPublish: true };
  const key = `${binding.cdnPrefix}/${FARCASTER_MANIFEST_PATH}`;
  let manifest;
  try {
    manifest = JSON.parse((await readPublishedSiteObject(key)).body.toString('utf8'));
  } catch (error) {
    if (isMissingObject(error)) return { republished: false, needsPublish: true };
    throw error;
  }
  const { accountAssociation: _previous, ...rest } = manifest;
  const next = association ? { accountAssociation: association, ...rest } : rest;
  await putPublishedSiteFile({
    cdnPrefix: binding.cdnPrefix,
    relativePath: FARCASTER_MANIFEST_PATH,
    content: Buffer.from(`${JSON.stringify(next, null, 2)}\n`),
    contentType: 'application/json',
  });
  log.info('Farcaster manifest re-published', { projectId, hostname, signed: Boolean(association) });
  return { republished: true, needsPublish: false };
}

function describe(hostname, stored, extra = {}) {
  const verdict = stored ? validateAccountAssociation(stored, hostname) : null;
  return {
    domain: hostname,
    manifestUrl: manifestUrlFor(hostname),
    signTool: FARCASTER_MANIFEST_TOOL_URL,
    signed: Boolean(verdict?.ok),
    fid: verdict?.ok ? verdict.fid : null,
    ...extra,
  };
}

/** Current state for the Publish modal's "sign your manifest" step. */
export async function farcasterAssociationStatus({ projectId }) {
  const hostname = publishedSiteHostname(projectId);
  const internal = await convexInternal();
  const [row, binding] = await Promise.all([
    convexQuery(internal.projects.getInternal, { projectId }),
    liveBinding(projectId, hostname),
  ]);
  return describe(hostname, row?.farcasterAccountAssociation || null, { live: Boolean(binding) });
}

/**
 * Validate, store and re-publish. Returns `{ status, body }` so the route
 * answers 400 with the precise reason when the paste is wrong.
 */
export async function setFarcasterAssociation({ projectId, userId, association }) {
  const hostname = publishedSiteHostname(projectId);
  const verdict = validateAccountAssociation(association, hostname);
  if (!verdict.ok) return { status: 400, body: { error: verdict.error, domain: hostname } };
  const stored = { header: association.header, payload: association.payload, signature: association.signature };
  const internal = await convexInternal();
  await convexMutation(internal.projects.setFarcasterAccountAssociation, { projectId, userId, association: stored });
  const republish = await republishManifest({ projectId, hostname, association: stored });
  return { status: 200, body: describe(hostname, stored, { live: !republish.needsPublish, ...republish }) };
}

export async function clearFarcasterAssociation({ projectId, userId }) {
  const hostname = publishedSiteHostname(projectId);
  const internal = await convexInternal();
  await convexMutation(internal.projects.setFarcasterAccountAssociation, { projectId, userId });
  const republish = await republishManifest({ projectId, hostname, association: null });
  return { status: 200, body: describe(hostname, null, { live: !republish.needsPublish, ...republish }) };
}
