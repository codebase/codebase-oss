/**
 * What a Codebase-hosted deploy looks like to a poller. A publish runs in the
 * background (services/codebasePublishJobs.js) and the Convex deployment row
 * is the source of truth: `building` until the job finishes it as `ready`
 * (with the URL and result detail) or `error` (with a code and a readable
 * message).
 *
 * A row still `building` after the stale window, with no job for it in this
 * process, was cut off (a backend restart or a crashed job) and reads as
 * `error` with code `interrupted`; a poll persists that.
 */
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('CodebaseDeployStatus');

/** deployIds of the publishes queued or running in this process. */
const activePublishes = new Set();

export function markPublishActive(deployId) { activePublishes.add(deployId); }
export function markPublishDone(deployId) { activePublishes.delete(deployId); }
export function isPublishActive(deployId) { return activePublishes.has(deployId); }

const DEFAULT_STALE_MS = 20 * 60 * 1000;

/** How long a publish may stay `building` before it reads as interrupted. */
export function publishStaleMs() {
  const value = Number(process.env.CODEBASE_PUBLISH_STALE_MS);
  return Number.isFinite(value) && value > 0 ? value : DEFAULT_STALE_MS;
}

export const INTERRUPTED_MESSAGE = 'The publish stopped before it finished (the server restarted or the job was cut off). Publish again.';

const READY_DETAIL = ['hostname', 'listing', 'farcaster', 'ogImageUrl'];
const ERROR_DETAIL = ['buildError', 'checklist', 'files', 'findings'];

async function convexInternal() {
  return (await import('../../convex/_generated/api.js')).internal;
}

function parseDetail(raw, keys) {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    return Object.fromEntries(keys.filter((key) => parsed[key] !== undefined && parsed[key] !== null).map((key) => [key, parsed[key]]));
  } catch {
    return {};
  }
}

/** A row the stale window has given up on. */
export function isInterruptedRow(row, now = Date.now()) {
  if (!row || (row.provider && row.provider !== 'codebase')) return false;
  if (row.status !== 'building' && row?.status !== 'pending') return false;
  if (isPublishActive(row.deployId)) return false;
  return now - Number(row.createdAt || 0) > publishStaleMs();
}

/** The poll answer for a deployment row. */
export function codebaseDeployView(row, now = Date.now()) {
  const base = { deployId: row.deployId, provider: 'codebase', url: row.url || null };
  if (isInterruptedRow(row, now)) {
    return { ...base, status: 'error', code: 'interrupted', message: INTERRUPTED_MESSAGE, error: INTERRUPTED_MESSAGE };
  }
  if (row.status === 'building' || row.status === 'pending') {
    return { ...base, status: 'building', startedAt: row.createdAt };
  }
  if (row.status === 'error') {
    const message = row.error || 'Publishing failed.';
    return { ...base, status: 'error', code: row.errorCode || 'PUBLISH_FAILED', message, error: message, ...parseDetail(row.detail, ERROR_DETAIL) };
  }
  return { ...base, status: row.status, ...parseDetail(row.detail, READY_DETAIL) };
}

const BASE_UPDATE_FIELDS = ['deployId', 'status', 'url', 'error'];

/**
 * Move a Codebase deployment row on. An unguarded update retries with the
 * original fields only if Convex refuses the newer ones (a backend running
 * ahead of its Convex deploy), so the row never stays `building` over a
 * schema mismatch.
 */
export async function updateCodebaseDeployment(fields) {
  const internal = await convexInternal();
  const args = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  try {
    return await convexMutation(internal.deploy.updateDeploymentStatus, args);
  } catch (err) {
    // A guarded update must not lose its guard; let it fail instead.
    if (args.expectStatus !== undefined) throw err;
    const basic = Object.fromEntries(Object.entries(args).filter(([key]) => BASE_UPDATE_FIELDS.includes(key)));
    if (Object.keys(basic).length === Object.keys(args).length) throw err;
    log.warn('Deployment update refused; retrying with the basic fields', { deployId: fields.deployId, error: err.message });
    return convexMutation(internal.deploy.updateDeploymentStatus, basic);
  }
}

/**
 * Poll a Codebase deployment. Callers authorize the row's owner first.
 */
export async function pollCodebase({ deployId }) {
  const row = await convexQuery((await convexInternal()).deploy.getDeploymentByDeployId, { deployId });
  if (!row) {
    return { deployId, provider: 'codebase', url: null, status: 'error', code: 'not_found', message: 'Deployment not found', error: 'Deployment not found' };
  }
  const view = codebaseDeployView(row);
  if (view.code === 'interrupted') {
    updateCodebaseDeployment({
      deployId, status: 'error', error: INTERRUPTED_MESSAGE, errorCode: 'interrupted', expectStatus: row.status,
    }).catch((err) => log.warn('Marking an interrupted publish failed', { deployId, error: err.message }));
  }
  return view;
}
