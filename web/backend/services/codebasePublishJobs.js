/**
 * Codebase-hosted publishing in the background. A publish runs a clean
 * production build and a CDN upload, which can take minutes; held inside one
 * request it outlived the edge timeout and the caller saw a 504 for a publish
 * that went on to succeed. The routes now answer 202 once the cheap checks
 * pass and the `building` row is recorded, and callers poll that row
 * (services/codebaseDeployStatus.js).
 *
 * Jobs run in this process, a few at a time, one per project. The Convex row
 * is the source of truth: a job that dies with the process leaves its row
 * `building`, which reads as `interrupted` after the stale window.
 */
import { convexMutation } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { deployErrorResponse } from './deployErrors.js';
import { deployToCodebase, precheckCodebaseHosting } from './codebaseDeployProvider.js';
import { markPublishActive, markPublishDone, updateCodebaseDeployment } from './codebaseDeployStatus.js';
import { precheckPublish, preparePublish } from './publishGate.js';

const log = createLogger('CodebasePublishJobs');

const MAX_QUEUED = 25;
const DETAIL_MAX_CHARS = 32_000;
const BUILD_LOG_TAIL_LINES = 20;

/** Publishes allowed to build at once in this process. */
export function publishConcurrency() {
  const value = Number.parseInt(process.env.CODEBASE_PUBLISH_CONCURRENCY || '', 10);
  return Number.isFinite(value) && value > 0 ? value : 2;
}

const queue = [];
const running = new Set();
/** projectId -> deployId (or a reservation while the publish is starting). */
const projectsInFlight = new Map();
const RESERVED = Symbol('reserved');

async function convexInternal() {
  return (await import('../../convex/_generated/api.js')).internal;
}

function failure(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * Start a Codebase publish. Answers `{ status, body }`: 202 with the deploy id
 * and its poll path, or a 4xx refusal. Throws errors carrying `code`/`status`
 * for hosting refusals (NOT_CONFIGURED, SITE_SUSPENDED) and an unrecorded row.
 *
 * @param {object} args
 * @param {string} args.pollBase — the status route prefix the caller polls
 */
export async function startCodebasePublish({ userId, projectId, project, projectDir, name, pollBase }) {
  const inFlight = projectsInFlight.get(projectId);
  if (inFlight) {
    const existing = typeof inFlight === 'string' ? { deployId: inFlight, poll: `${pollBase}/${inFlight}` } : {};
    return {
      status: 409,
      body: { error: 'A publish of this project is already running. Poll it instead of starting another.', code: 'PUBLISH_IN_PROGRESS', ...existing },
    };
  }
  if (queue.length >= MAX_QUEUED) {
    return { status: 503, body: { error: 'Publishing is busy right now. Try again in a minute.', code: 'PUBLISH_BUSY' } };
  }

  projectsInFlight.set(projectId, RESERVED);
  let started = false;
  try {
    await precheckCodebaseHosting(projectId);
    const refusal = await precheckPublish({ provider: 'codebase', project, projectDir });
    if (refusal) return refusal;

    const deployId = `cb-${projectId}-${Date.now()}`;
    try {
      await convexMutation((await convexInternal()).deploy.recordDeployment, {
        projectId, userId, provider: 'codebase', deployId, status: 'building',
      });
    } catch (err) {
      log.warn('Recording a new publish failed; not starting it', { projectId, error: err.message });
      throw failure(503, 'DEPLOY_RECORD_UNAVAILABLE', 'The publish could not be recorded, so it was not started. Retry shortly.');
    }

    projectsInFlight.set(projectId, deployId);
    markPublishActive(deployId);
    started = true;
    queue.push({ userId, projectId, project, projectDir, name, deployId });
    pump();
    log.info('Codebase publish queued', { projectId, deployId, queued: queue.length, running: running.size });
    return {
      status: 202,
      body: { deployId, provider: 'codebase', status: 'building', poll: `${pollBase}/${deployId}` },
    };
  } finally {
    if (!started) projectsInFlight.delete(projectId);
  }
}

function pump() {
  while (running.size < publishConcurrency() && queue.length > 0) {
    const job = queue.shift();
    const task = runJob(job).finally(() => {
      running.delete(task);
      markPublishDone(job.deployId);
      if (projectsInFlight.get(job.projectId) === job.deployId) projectsInFlight.delete(job.projectId);
      pump();
    });
    running.add(task);
  }
}

/** Resolves once every queued and running publish has finished (tests, shutdown). */
export async function drainCodebasePublishes() {
  while (running.size > 0 || queue.length > 0) {
    await Promise.allSettled([...running]);
  }
}

async function runJob(job) {
  const startedAt = Date.now();
  let prepared = null;
  try {
    prepared = await preparePublish({ provider: 'codebase', project: job.project, projectId: job.projectId, projectDir: job.projectDir });
    if (prepared.refusal) {
      await recordFailure(job, refusalFailure(prepared.refusal));
      return;
    }
    await deployToCodebase({
      userId: job.userId,
      projectId: job.projectId,
      projectDir: prepared.publishDir,
      ...(prepared.exactRoot ? { exactRoot: true } : {}),
      name: job.name,
      project: job.project,
      deployId: job.deployId,
    });
    log.info('Codebase publish finished', { projectId: job.projectId, deployId: job.deployId, ms: Date.now() - startedAt });
  } catch (err) {
    await recordFailure(job, errorFailure(err, job));
  } finally {
    await prepared?.cleanup?.();
  }
}

async function recordFailure(job, { code, message, detail }) {
  log.info('Codebase publish failed', { projectId: job.projectId, deployId: job.deployId, code });
  let encoded = detail && Object.keys(detail).length > 0 ? JSON.stringify(detail) : undefined;
  if (encoded && encoded.length > DETAIL_MAX_CHARS) encoded = undefined;
  try {
    await updateCodebaseDeployment({ deployId: job.deployId, status: 'error', error: message.slice(0, 1000), errorCode: code, detail: encoded });
  } catch (err) {
    log.warn('Recording a failed publish failed', { deployId: job.deployId, error: err.message });
  }
}

// ─── Failure summaries ──────────────────────────────────────────────

const ABSOLUTE_PATH = /(^|[\s'"`(=[,])(\/[^\s'"`(),]+)/g;

function shortenPath(absolute) {
  const staged = absolute.match(/\/codebase-publish-[^/]+\/(.+)$/);
  if (staged) return staged[1];
  const container = absolute.match(/^\/build\/(.+)$/);
  if (container) return container[1];
  const parts = absolute.split('/').filter(Boolean);
  return parts.slice(-2).join('/');
}

/** Replace server filesystem paths with project-relative (or trailing) parts. */
export function scrubPaths(text) {
  return String(text || '').replace(ABSOLUTE_PATH, (_match, lead, absolute) => `${lead}${shortenPath(absolute)}`);
}

/** `{ headline, tail }` of a build log: the first error line and the last lines. */
export function summariseBuildLog(raw) {
  const lines = scrubPaths(raw).split('\n').map((line) => line.trimEnd()).filter((line) => line.trim());
  const tail = lines.slice(-BUILD_LOG_TAIL_LINES);
  const headline = tail.find((line) => /error|failed|cannot find|not found/i.test(line)) || tail[tail.length - 1] || '';
  return { headline: headline.trim().slice(0, 300), tail: tail.join('\n') };
}

function refusalFailure(refusal) {
  const body = refusal?.body || {};
  if (body.code === 'BUILD_FAILED' || body.buildError) {
    const { headline, tail } = summariseBuildLog(body.buildError);
    return {
      code: 'BUILD_FAILED',
      message: headline ? `The production build failed: ${headline}` : 'The production build failed.',
      detail: tail ? { buildError: tail } : {},
    };
  }
  if (body.checklist) {
    const failed = (body.checklist.checks || [])
      .filter((check) => check?.status === 'fail' || check?.ok === false)
      .map((check) => check.name || check.id)
      .filter(Boolean);
    return {
      code: 'LAUNCH_CHECKS_FAILED',
      message: `${body.error || 'The launch checks failed.'}${failed.length ? ` Failed: ${failed.join('; ')}.` : ''}`,
      detail: { checklist: body.checklist },
    };
  }
  return {
    code: body.code || 'PUBLISH_REFUSED',
    message: scrubPaths(body.error || 'The publish was refused.'),
    detail: body.files ? { files: body.files } : {},
  };
}

// Failures the provider raises with a message written for the owner.
const READABLE_CODES = new Set(['DOMAIN_REGISTRATION_FAILED', 'SITE_SUSPENDED', 'NOT_CONFIGURED']);

function errorFailure(err, job) {
  if (deployErrorResponse(err) || READABLE_CODES.has(err?.code)) {
    return {
      code: err.code || 'PUBLISH_FAILED',
      message: scrubPaths(err.message),
      detail: Array.isArray(err.findings) ? { findings: err.findings } : {},
    };
  }
  log.error('Codebase publish crashed', { projectId: job.projectId, deployId: job.deployId, error: err?.message });
  return { code: 'PUBLISH_FAILED', message: 'Publishing failed unexpectedly. Try again, and contact support if it keeps failing.', detail: {} };
}
