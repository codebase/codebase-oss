/**
 * @openapi
 * /api/v1/builds:
 *   post:
 *     summary: Trigger a build
 *     description: >
 *       Start a headless AI build for a project. Returns a session ID for status polling.
 *       Send an `Idempotency-Key` header to make retries safe: a repeat returns the
 *       original session instead of starting another build.
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/IdempotencyKey'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [prompt]
 *             properties:
 *               prompt: { type: string, description: Build instructions }
 *               model: { type: string, description: 'LLM model (default: auto)' }
 *               projectId: { type: string, description: 'Existing project ID (omit to create new)' }
 *               scaffold: { type: string, description: 'Scaffold id to start from (default: routed from the prompt). Use scaffold-base for a Base onchain app.' }
 *               recipe:
 *                 type: string
 *                 enum: [payments, social, game, mint]
 *                 description: 'What the Base app is for; only with scaffold: scaffold-base. payments = tips/checkout/donations, social = GM/guestbooks/polls, game = a mini-game with onchain scores, mint = an ERC-721 mint page.'
 *     responses:
 *       202:
 *         description: Build accepted — poll the `poll` URL for status
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessionId: { type: string }
 *                 projectId: { type: string }
 *                 status: { type: string, enum: [building] }
 *                 continued: { type: boolean, description: 'True only when the requested existing project was resumed' }
 *                 model: { type: string }
 *                 poll: { type: string, description: 'URL to poll for build status' }
 *                 workspaceUrl: { type: string, description: 'The project in the Codebase workspace' }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       402:
 *         description: >
 *           Payment required; nothing was started. The account is out of credits, or
 *           this API key reached the credit limit its owner set, or builds still running on
 *           the key hold the rest of it (`code: key-budget-exhausted`).
 *           The owner raises or clears a key's limit under Settings → API keys.
 *           Without credentials, or with the key of an x402 wallet account that is out of
 *           credits, the response also carries a `PAYMENT-REQUIRED` header: paying with an
 *           x402 client on the same request provisions a wallet account (no key) or tops up
 *           the existing one (its key), and the build starts.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error: { type: string }
 *                 error_description: { type: string }
 *                 code: { type: string, description: 'key-budget-exhausted when the key limit refused it; otherwise the billing reason' }
 *                 creditsRemaining: { type: integer, description: 'Account credits left, when known' }
 *                 keyBudget:
 *                   type: object
 *                   description: 'Present for key-budget-exhausted'
 *                   properties:
 *                     prefix: { type: string }
 *                     budgetCredits: { type: integer }
 *                     creditsSpent: { type: integer }
 *                     creditsRemaining: { type: integer }
 *                     creditsInFlight: { type: integer, description: 'Credits held by builds still running on this key, when that is why the build was refused' }
 *       409:
 *         description: >
 *           The project already has a build running or cannot be resumed, or the
 *           Idempotency-Key was reused for a different request or is still in progress.
 *       500:
 *         description: Failed to start build
 *       503:
 *         description: Billing or the Idempotency-Key store is temporarily unavailable; nothing was started
 *
 * /api/v1/builds/{sessionId}/status:
 *   get:
 *     summary: Get build status
 *     description: >
 *       Current or final state of a build. The final state is persisted with the
 *       project, so it is still returned after the server restarts or the live
 *       session is evicted. A build that was running when the server restarted is
 *       reported as `failed` with `interrupted: true`; retry or resume it to run it again.
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Build status, plus the preview, workspace and source links to hand to a human
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - type: object
 *                   properties:
 *                     sessionId: { type: string }
 *                     status: { type: string, enum: [building, completed, failed, cancelled, rejected, idle] }
 *                     projectId: { type: string }
 *                     filesCreated: { type: array, items: { type: string } }
 *                     fileCount: { type: integer, description: 'Files changed by the finished build' }
 *                     finishedAt: { type: integer, description: 'Epoch ms when the build reached its final state' }
 *                     error: { type: string, description: 'Raw terminal error text (see failure for the readable form)' }
 *                     interrupted: { type: boolean, description: 'True when the build was cut off by a server restart' }
 *                     summary: { type: string, maxLength: 600, description: 'Completed builds only. Plain-text summary of what the build made or changed, written by the build agent; relay it to your human. Absent for builds that finished before this field existed.' }
 *                     changedFiles: { type: array, maxItems: 50, items: { type: string }, description: 'Completed builds only. Distinct project paths the build wrote, first 50.' }
 *                 - $ref: '#/components/schemas/BuildHandoff'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       503:
 *         description: Persisted build state is temporarily unreadable; retry
 *
 * /api/v1/builds/{sessionId}/events:
 *   get:
 *     summary: Stream build events
 *     description: Server-Sent Events stream with replay for remote clients that cannot use the browser WebSocket protocol.
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: since
 *         schema: { type: string }
 *         description: Last received event id; replay starts after this event when present.
 *     responses:
 *       200:
 *         description: Build event stream
 *         content:
 *           text/event-stream:
 *             schema: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing builds:read scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *
 * /api/v1/builds/{sessionId}/cancel:
 *   post:
 *     summary: Cancel a running build
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Cancel request accepted
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing builds:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       503:
 *         description: cancel_unconfirmed — queue removal or worker signaling could not be confirmed; retry cancellation
 *
 * /api/v1/builds/{sessionId}/retry:
 *   post:
 *     summary: Retry a build turn
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/IdempotencyKey'
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: false
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               prompt: { type: string, description: Optional replacement instructions for this retry }
 *     responses:
 *       202:
 *         description: Retry accepted
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       402:
 *         description: >
 *           Payment required; nothing was started. The account is out of credits, or
 *           this API key reached the credit limit its owner set, or builds still running on
 *           the key hold the rest of it (`code: key-budget-exhausted`).
 *           The owner raises or clears a key's limit under Settings → API keys.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error: { type: string }
 *                 error_description: { type: string }
 *                 code: { type: string, description: 'key-budget-exhausted when the key limit refused it; otherwise the billing reason' }
 *                 creditsRemaining: { type: integer, description: 'Account credits left, when known' }
 *                 keyBudget:
 *                   type: object
 *                   description: 'Present for key-budget-exhausted'
 *                   properties:
 *                     prefix: { type: string }
 *                     budgetCredits: { type: integer }
 *                     creditsSpent: { type: integer }
 *                     creditsRemaining: { type: integer }
 *                     creditsInFlight: { type: integer, description: 'Credits held by builds still running on this key, when that is why the build was refused' }
 *       403:
 *         description: Forbidden — missing builds:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         description: Build already running, or the Idempotency-Key was reused for a different request or is still in progress
 *
 * /api/v1/builds/{sessionId}/resume:
 *   post:
 *     summary: Resume or attach to a build
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - $ref: '#/components/parameters/IdempotencyKey'
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Active build stream returned
 *       202:
 *         description: Resume build accepted
 *       402:
 *         description: >
 *           Payment required; nothing was started. The account is out of credits, or
 *           this API key reached the credit limit its owner set, or builds still running on
 *           the key hold the rest of it (`code: key-budget-exhausted`).
 *           The owner raises or clears a key's limit under Settings → API keys.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error: { type: string }
 *                 error_description: { type: string }
 *                 code: { type: string, description: 'key-budget-exhausted when the key limit refused it; otherwise the billing reason' }
 *                 creditsRemaining: { type: integer, description: 'Account credits left, when known' }
 *                 keyBudget:
 *                   type: object
 *                   description: 'Present for key-budget-exhausted'
 *                   properties:
 *                     prefix: { type: string }
 *                     budgetCredits: { type: integer }
 *                     creditsSpent: { type: integer }
 *                     creditsRemaining: { type: integer }
 *                     creditsInFlight: { type: integer, description: 'Credits held by builds still running on this key, when that is why the build was refused' }
 *       409:
 *         description: The Idempotency-Key was reused for a different request or is still in progress
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing builds:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
import { Router } from 'express';
import { PROMPT_MAX_CHARS } from '../../constants/api.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { isX402Account, x402OrApiKey, x402TopUpChallenge } from '../../middleware/x402Gate.js';
import { deriveBuildCreationIdentity, rateLimit } from '../../middleware/rateLimit.js';
import { inlineAttachments } from '../../lib/inlineAttachments.js';
import { idempotency } from '../../lib/idempotency.js';
import {
  createSession,
  getSession,
  restoreSession,
  persistSession,
  sessions,
  switchModel,
} from '../../agent/sessionManager.js';
import { ensurePreviewRunning, stopServer } from '../../services/processManager.js';
import { projectService } from '../../services/projectService.js';
import { runBuildTurn, stopBuild } from '../../agent/nativeStreamProcessor.js';
import { createReplayBuildEventSink, createSessionBuildEventSink, getBuildEvents, recordBuildEvent, subscribeBuildEvents } from '../../agent/buildEventSink.js';
import { cancelBuildJobs } from '../../lib/buildQueue.js';
import { cancelPendingPipeline } from '../../ws/pipelineCancellation.js';
import { DEFAULT_MODEL } from '../../providers/registry.js';
import { createLogger } from '../../lib/logger.js';
import { convexMutation } from '../../lib/convexClient.js';
import { checkBuildAllowed } from '../../services/creditService.js';
import { buildHandoff, workspaceUrlFor } from '../../lib/agentHandoff.js';
import { bindKeyBudgetToBuild, releaseKeyBudget, reserveKeyBudget } from '../../lib/apiKeyBudget.js';
import { randomUUID } from 'crypto';
import { buildProgressOf, buildTimelineOf } from '../../agent/buildRun.js';
import { BASE_RECIPES, isBaseRecipe } from '../../services/baseRecipes.js';
import { BASE_SCAFFOLD, isBaseScaffold } from '../../services/scaffoldResolver.js';

const log = createLogger('V1Builds');
const router = Router();
const PREVIEW_API_START_WAIT_MS = 4_000;

const limitBuildCreation = rateLimit({
  family: 'builds.create',
  identifier: deriveBuildCreationIdentity,
  limits: {
    anon:    { capacity: 2,  refillPerSec: 2 / 60 },
    free:    { capacity: 5,  refillPerSec: 5 / 60 },
    starter: { capacity: 15, refillPerSec: 15 / 60 },
    builder: { capacity: 30, refillPerSec: 30 / 60 },
    pro:     { capacity: -1, refillPerSec: -1 },
  },
});

// Build-starting routes honour Idempotency-Key, scoped to the key's user.
// They answer in well under the pending window, which only bounds how long a
// claim survives a process that died mid-request.
const buildIdempotency = idempotency({
  owner: (req) => (req.userId ? `user:${req.userId}` : null),
  pendingTtlSeconds: 120,
});

function callerCanReadSession(req, session) {
  const callerScopes = req.apiKey?.scopes || [];
  const isAdmin = callerScopes.includes('admin:*');
  // Deny unowned sessions — a falsy session.userId must not grant access.
  return !!session && (isAdmin || (!!session.userId && session.userId === req.userId));
}

function callerCanWriteProject(req, project) {
  const callerScopes = req.apiKey?.scopes || [];
  const isAdmin = callerScopes.includes('admin:*');
  return !!project && (isAdmin || (!!project.userId && project.userId === req.userId));
}

const INTERRUPTED_BUILD_ERROR = 'Build was interrupted before it finished (the server restarted). Retry or resume to run it again.';

/** In-flight restores, keyed by caller + session, so concurrent polls share one. */
const pendingRestores = new Map();

/**
 * Resolve the caller's session, falling back to durable storage when the
 * in-memory entry is gone (restart or eviction). restoreSession enforces the
 * persisted owner; the caller check runs again on whatever comes back.
 * Returns { session } on success, or { status, body } to send.
 */
async function loadCallerSession(req, sessionId) {
  const notFound = { status: 404, body: { error: 'Session not found' } };
  const live = getSession(sessionId);
  if (live) return callerCanReadSession(req, live) ? { session: live } : notFound;
  if (!req.userId) return notFound;

  const restoreKey = `${req.userId}\0${sessionId}`;
  let pending = pendingRestores.get(restoreKey);
  if (!pending) {
    pending = Promise.resolve()
      .then(() => restoreSession(sessionId, req.userId))
      .finally(() => pendingRestores.delete(restoreKey));
    pendingRestores.set(restoreKey, pending);
  }

  let restored;
  try {
    restored = await pending;
  } catch (err) {
    if (err?.code === 'FORBIDDEN') return notFound;
    log.warn('v1 build session restore failed', { sessionId, error: err.message });
    return {
      status: 503,
      body: {
        error: 'session_store_unavailable',
        error_description: 'Build state is temporarily unavailable. Retry shortly.',
      },
    };
  }

  const session = restored?.entry || getSession(sessionId);
  if (!callerCanReadSession(req, session)) return notFound;
  // A build that was running when the process died has no terminal outcome.
  // Stamp the restore time so status reports it as interrupted until a later
  // build finishes, instead of idle or a stale "completed".
  if (restored?.buildInterrupted && !session.buildInterruptedAt) {
    session.buildInterruptedAt = Date.now();
  }
  return { session };
}

function isBuildActive(session) {
  const phase = typeof session?.phase?.get === 'function' ? session.phase.get() : null;
  return !!session && (
    session.buildStartPending === true
    || session.state === 'running'
    || session.isGenerating === true
    || (phase && phase !== 'idle')
  );
}

/**
 * Status shared by the status poll and the SSE snapshot. Derived from the
 * build state machine plus the terminal outcome marker, which survives a
 * restart in the project metadata. A build cut off by a restart has no
 * outcome newer than the restore, so it reads as failed + interrupted.
 */
function describeBuildState(session) {
  const active = isBuildActive(session);
  const outcome = session.lastBuildOutcome;
  const interrupted = !active
    && Number.isFinite(session.buildInterruptedAt)
    && !(Number(outcome?.finishedAt) > session.buildInterruptedAt);
  const terminal = !active && !interrupted ? outcome || null : null;
  const status = active
    ? 'building'
    : interrupted
      ? 'failed'
      : outcome?.status || (session.buildCompleted ? 'completed' : 'idle');
  const terminalFields = {
    ...(Number.isFinite(terminal?.fileCount) ? { fileCount: terminal.fileCount } : {}),
    ...(Number.isFinite(terminal?.finishedAt) ? { finishedAt: terminal.finishedAt } : {}),
    ...(interrupted ? { interrupted: true, error: INTERRUPTED_BUILD_ERROR } : {}),
    ...(terminal?.error ? { error: terminal.error } : {}),
    ...(terminal?.status === 'completed' && typeof terminal.summary === 'string' ? { summary: terminal.summary } : {}),
    ...(terminal?.status === 'completed' && Array.isArray(terminal.changedFiles) ? { changedFiles: terminal.changedFiles } : {}),
  };
  return { active, status, terminal, terminalFields };
}

function writeSseEvent(res, event) {
  res.write(`id: ${event.id}\n`);
  res.write(`event: ${event.type}\n`);
  res.write(`data: ${JSON.stringify({ ts: event.ts, type: event.type, ...event.payload })}\n\n`);
}

function normalizeBuildPrompt(rawPrompt, fallbackPrompt) {
  const prompt = rawPrompt === undefined ? fallbackPrompt : rawPrompt;
  if (typeof prompt !== 'string') return { error: 'prompt must be a string' };
  const trimmed = prompt.trim();
  if (!trimmed) return { error: 'prompt must not be empty' };
  if (trimmed.length > PROMPT_MAX_CHARS) return { error: 'prompt must be ≤50,000 characters' };
  return { prompt: trimmed };
}

function unwrapCreatedSession(created) {
  return created?.entry || created;
}

function isAuthorizedQaBuild(req) {
  return req.headers['x-codebase-qa'] === 'true'
    && req.apiKey?.scopes?.includes('admin:*');
}

/**
 * The owner's per-key limit, then the account gate. On success the verdict
 * carries `keyReservation`, which the caller must hand to startSessionBuild
 * or release (releaseKeyBudget) on every other path.
 */
async function preflightBuildAccess(req, modelId, options = {}) {
  // The owner's per-key limit binds every key, admin:* included. Checked and
  // reserved in one synchronous step, before any await, so simultaneous
  // requests on one key cannot both spend the same remaining credits.
  const { denial, reservation } = reserveKeyBudget(req.apiKey);
  if (denial) return denial;
  const verdict = await accountBuildAccess(req, modelId, options);
  if (!verdict?.allowed) {
    releaseKeyBudget(null, reservation);
    return verdict;
  }
  return { ...verdict, keyReservation: reservation };
}

async function accountBuildAccess(req, modelId, { prospectiveProject = false } = {}) {
  const scopes = req.apiKey?.scopes || [];
  if (!req.userId || scopes.includes('admin:*')) {
    return { allowed: true };
  }
  try {
    return await checkBuildAllowed(req.userId, modelId, { prospectiveProject });
  } catch (err) {
    // Fail closed. This used to "defer to the runtime gate", which failed
    // open on the same outage, so a Convex blip made every API build free
    // (T1.8). The client retries; nothing was charged.
    log.warn('Build access preflight unavailable — refusing build', {
      userId: req.userId,
      modelId,
      error: err.message,
    });
    return {
      allowed: false,
      code: 'billing_unavailable',
      reason: 'Billing is temporarily unavailable. Please retry shortly — you have not been charged.',
    };
  }
}

function sendBuildAccessDenied(res, verdict) {
  const code = verdict.code || 'build_not_allowed';
  const retryAfter = verdict.retryAfterMs
    ? Math.max(1, Math.ceil(verdict.retryAfterMs / 1000))
    : null;
  if (retryAfter) res.setHeader('Retry-After', String(retryAfter));

  const status = code === 'concurrent-builds'
    ? 429
    : code === 'project-cap'
      ? 409
      : code === 'circuit-open' || code === 'billing_unavailable'
        ? 503
        : ['banned', 'suspended', 'model-blocked', 'model-daily-cap'].includes(code)
          ? 403
          : 402;
  const error = code;
  const description = verdict.reason || 'This build is not currently allowed.';

  return res.status(status).json({
    error,
    error_description: description,
    code,
    ...(retryAfter ? { retryAfter, retryAfterMs: verdict.retryAfterMs } : {}),
    ...(Number.isFinite(verdict.creditsRemaining) ? { creditsRemaining: verdict.creditsRemaining } : {}),
    ...(verdict.keyBudget ? { keyBudget: verdict.keyBudget } : {}),
  });
}

/**
 * POST /api/v1/builds only: a wallet account refused for credits gets the
 * x402 top-up offer (PAYMENT-REQUIRED) instead of a bare 402, since paying on
 * this route tops the same account up. Everyone else gets the plain refusal.
 */
async function denyBuildCreation(req, res, verdict) {
  if (verdict.code === 'insufficient-credits' && isX402Account(req.userId)) {
    const extra = {
      error_description: verdict.reason || 'Not enough credits for this build.',
      ...(Number.isFinite(verdict.creditsRemaining) ? { creditsRemaining: verdict.creditsRemaining } : {}),
    };
    if (await x402TopUpChallenge(req, res, extra)) return undefined;
  }
  return sendBuildAccessDenied(res, verdict);
}

function startSessionBuild(session, prompt, action, {
  trafficClass = 'organic',
  keyReservation = null,
  followUpPrompt = null,
} = {}) {
  // The change this turn was asked for. The browser sets it from the chat;
  // without it an API follow-up was summarized with no request to describe
  // (and follow-up history skipped it), so its status summary came back as
  // the generic "Updated N file(s)".
  if (followUpPrompt) session.lastFollowUpPrompt = followUpPrompt;
  // This function owns the key reservation from here: it ends when the build
  // turn settles (complete, fail, cancel, abort, stream crash), or right away
  // if the build cannot be launched.
  const keyBudget = bindKeyBudgetToBuild(session, keyReservation);
  try {
    launchSessionBuild(session, prompt, action, trafficClass, keyBudget);
  } catch (err) {
    session.buildStartPending = false;
    releaseKeyBudget(session, keyBudget);
    throw err;
  }
}

function launchSessionBuild(session, prompt, action, trafficClass, keyBudget) {
  // Close the acceptance-to-run gap. runBuildTurn enters a concurrency queue,
  // so the session may not transition to running until a later microtask.
  // Without this marker, an immediate second request can start the same
  // project twice and the first status poll can incorrectly return idle.
  session.buildStartPending = true;
  session.lastActivity = Date.now();
  // A resumed session retains the previous turn's start timestamp. Clear it
  // at acceptance so status clients do not charge queue wait against the new
  // turn's execution budget. markBuildStarted sets the authoritative value.
  session.buildStartedAt = null;
  session.buildQueued = true;
  recordBuildEvent(session.sessionId, action, {
    sessionId: session.sessionId,
    projectId: session.projectId,
    model: session.model || DEFAULT_MODEL,
  });
  const eventSink = createReplayBuildEventSink(session.sessionId);
  runBuildTurn(prompt, session, eventSink, { trafficClass })
    .catch(err => {
      recordBuildEvent(session.sessionId, 'failed', { sessionId: session.sessionId, error: err.message });
      log.error('Background build failed', { sessionId: session.sessionId, action, error: err.message });
    })
    .finally(() => {
      session.buildStartPending = false;
      releaseKeyBudget(session, keyBudget);
    });
}

async function persistCanceledBuildState(session) {
  if (!session?.projectId || !session.currentBuildId) return false;
  try {
    const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'));
    const mutation = mod.internal?.projects?.setPreviewState;
    if (!mutation) return false;
    await convexMutation(mutation, {
      projectId: session.projectId,
      previewState: {
        status: 'canceled',
        reason: 'user-cancelled',
        buildId: session.currentBuildId,
        validatedAt: Date.now(),
      },
    });
    return true;
  } catch (err) {
    log.warn('Failed to persist canceled build state', {
      sessionId: session.sessionId,
      projectId: session.projectId,
      error: err.message,
    });
    return false;
  }
}

router.post(
  '/api/v1/builds',
  // API key if present; otherwise an x402 payment provisions the caller.
  x402OrApiKey({ scopes: ['builds:write'] }),
  buildIdempotency,
  limitBuildCreation,
  async (req, res) => {
  const { prompt, model, scaffold, recipe, projectId, attachments } = req.body || {};
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });
  if (typeof prompt !== 'string') return res.status(400).json({ error: 'prompt must be a string' });
  if (prompt.length > PROMPT_MAX_CHARS) return res.status(400).json({ error: 'prompt must be ≤50,000 characters' });
  if (scaffold != null && typeof scaffold !== 'string') {
    return res.status(400).json({ error: 'scaffold must be a string scaffold id' });
  }
  // A Base recipe is a prompt preset the backend owns (services/baseRecipes.js);
  // the request carries only the id, and only a Base scaffold gives it meaning.
  if (recipe != null) {
    if (!isBaseRecipe(recipe)) {
      return res.status(400).json({ error: `recipe must be one of ${BASE_RECIPES.map((r) => r.id).join(', ')}` });
    }
    if (!isBaseScaffold(scaffold)) {
      return res.status(400).json({ error: `recipe requires scaffold: "${BASE_SCAFFOLD}"` });
    }
  }
  if (projectId != null && (typeof projectId !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(projectId))) {
    return res.status(400).json({ error: 'projectId must be a valid project identifier' });
  }
  if (projectId && scaffold) {
    return res.status(400).json({ error: 'scaffold cannot be changed when continuing an existing project' });
  }

  // Optional text attachments (spec/context files) — inlined as fenced,
  // untrusted-input blocks. Text only; capped in count + total size.
  const inlined = inlineAttachments(prompt.trim(), attachments);
  if (inlined.error) return res.status(400).json({ error: inlined.error });
  const buildPrompt = inlined.prompt;

  // Held from the preflight until startSessionBuild takes it over.
  let keyReservation = null;
  try {
    let session;
    let action = 'accepted';

    if (projectId) {
      const project = await projectService.getProject(projectId);
      if (!callerCanWriteProject(req, project)) {
        return res.status(404).json({ error: 'Project not found' });
      }
      if (!project.sessionId) {
        return res.status(409).json({ error: 'Project has no resumable build session' });
      }

      session = getSession(project.sessionId);
      if (!session) {
        const restored = await restoreSession(project.sessionId, project.userId || req.userId);
        session = restored?.entry || getSession(project.sessionId);
      }
      if (!session || session.projectId !== project.id) {
        return res.status(409).json({ error: 'Project build session could not be restored' });
      }
      if (isBuildActive(session)) {
        return res.status(409).json({ error: 'Project already has a build in progress' });
      }
      const requestedModel = model || session.model || DEFAULT_MODEL;
      session.buildStartPending = true;
      let access;
      try {
        access = await preflightBuildAccess(req, requestedModel);
      } catch (err) {
        session.buildStartPending = false;
        throw err;
      }
      if (!access.allowed) {
        session.buildStartPending = false;
        return denyBuildCreation(req, res, access);
      }
      keyReservation = access.keyReservation;
      if (model && requestedModel !== session.model) {
        switchModel(session.sessionId, requestedModel);
      }
      action = 'continued';
    } else {
      const requestedModel = model || DEFAULT_MODEL;
      const access = await preflightBuildAccess(req, requestedModel, { prospectiveProject: true });
      if (!access.allowed) return denyBuildCreation(req, res, access);
      keyReservation = access.keyReservation;

      const sessionId = randomUUID();
      // Explicit scaffold wins; otherwise resolve from the prompt so API
      // builds get the same routing as Easy Mode (games → scaffold-game,
      // Next.js briefs → scaffold-next, etc.). Unknown explicit ids still fall
      // back to the default scaffold in build prep.
      const { resolveScaffoldFromQA } = await import('../../services/scaffoldResolver.js');
      const scaffoldId = scaffold || (await resolveScaffoldFromQA(prompt.trim())).scaffoldId;
      session = unwrapCreatedSession(await createSession({
        sessionId,
        userId: req.userId,
        modelId: requestedModel,
        prompt: buildPrompt,
        scaffoldId,
        // Stored on the session like the WS set-scaffold path, so follow-ups
        // keep the same intent and the publish checklist knows the recipe.
        recipe: recipe || null,
      }));
    }

    if (isAuthorizedQaBuild(req)) {
      session.isQaSession = true;
      session.qaUserId = `api:${req.userId || 'admin'}`;
    }

    // Fire-and-forget: the build runs in the background.
    // Client polls GET /api/v1/builds/:sessionId/status for progress.
    const reservation = keyReservation;
    keyReservation = null;
    startSessionBuild(session, buildPrompt, action, {
      trafficClass: isAuthorizedQaBuild(req) ? 'qa' : 'organic',
      keyReservation: reservation,
      followUpPrompt: projectId ? buildPrompt : null,
    });

    // Return immediately with session ID for polling
    res.status(202).json({
      sessionId: session.sessionId,
      projectId: session.projectId,
      status: 'building',
      continued: Boolean(projectId),
      model: session.model || model || DEFAULT_MODEL,
      poll: `/api/v1/builds/${session.sessionId}/status`,
      workspaceUrl: session.projectId ? workspaceUrlFor(session.projectId) : null,
    });
  } catch (err) {
    log.error('v1 build creation failed', { error: err.message });
    res.status(500).json({ error: 'Failed to start build' });
  } finally {
    // Refused or failed after the key check reserved room: free it.
    releaseKeyBudget(null, keyReservation);
  }
  },
);

router.get('/api/v1/builds/:sessionId/status', requireApiKey({ scopes: ['builds:read'] }), async (req, res) => {
  // 404 on missing or cross-user access — don't leak which sessionIds exist.
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;

  // Derive status from the build state machine (session.phase) + the terminal
  // outcome marker — not the legacy isGenerating/buildProgress flags, which were
  // unreliable (isGenerating was never set; buildProgress is set at start and
  // nulled at end, so it reported 'completed' during a build and 'idle' after).
  const { active, status, terminal, terminalFields } = describeBuildState(session);
  const progress = buildProgressOf(session);

  res.json({
    sessionId: session.sessionId,
    status,
    queued: active && session.buildQueued === true,
    ...(Number.isFinite(progress?.queuePosition)
      ? { queuePosition: progress.queuePosition }
      : {}),
    ...(Number.isFinite(progress?.queueDepth)
      ? { queueDepth: progress.queueDepth }
      : {}),
    ...(Number.isFinite(session.buildStartedAt)
      ? { buildStartedAt: session.buildStartedAt }
      : {}),
    projectId: session.projectId,
    filesCreated: progress?.filesCreated || terminal?.filesCreated || [],
    model: session.model,
    routing: session.currentRoutingReceipt || null,
    timeline: buildTimelineOf(session)?.snapshot?.() || [],
    ...terminalFields,
    ...buildHandoff(req, {
      projectId: session.projectId,
      ownerUserId: session.userId,
      outcome: terminal
        || (terminalFields.interrupted ? { status: 'failed', reason: 'interrupted', error: INTERRUPTED_BUILD_ERROR } : null),
    }),
  });
});

// Start (or reuse) the live preview server for a build's project and return the
// same-origin path the frontend iframe can load. Lets a client embed the
// generated app inline instead of bouncing to the workspace.
/**
 * @openapi
 * /api/v1/builds/{sessionId}/preview:
 *   post:
 *     summary: Start or reuse a build's live preview
 *     description: >
 *       Boots (or reuses) the preview server for the build's project and returns
 *       previewUrl, an authorized browser link on the project's own preview origin
 *       (owner with builds:read only). It is not tied to a Codebase sign-in, but
 *       it swaps its short-lived token for a cookie on a redirect, so a script must
 *       keep cookies across that redirect (curl -c jar -b jar -L). Cold
 *       starts return status "starting" while the preview continues booting.
 *       Scoped to the session owner; unknown or unowned sessions return 404.
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Preview is ready or starting
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - type: object
 *                   properties:
 *                     previewPath: { type: string, description: 'Deprecated same-origin path; only loads inside a signed-in browser. Use previewUrl.' }
 *                     status: { type: string, enum: [ready, starting, unavailable] }
 *                 - $ref: '#/components/schemas/BuildHandoff'
 *       404:
 *         description: Session not found or not owned by the caller
 */
router.post('/api/v1/builds/:sessionId/preview', requireApiKey({ scopes: ['builds:read'] }), async (req, res) => {
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;
  try {
    // previewPath is the legacy same-origin path (read by the dogfood
    // scripts); previewUrl is the link that works outside a browser session.
    const previewPath = `/preview/${session.projectId}`;
    const handoff = buildHandoff(req, { projectId: session.projectId, ownerUserId: session.userId });
    const { failure: _failure, ...links } = handoff;
    const startup = ensurePreviewRunning({
      projectId: session.projectId,
      projectDir: session.projectDir,
      scaffoldId: session.scaffoldId,
    }).catch((error) => ({
      ok: false,
      reason: 'start-failed',
      error: error.message,
    }));
    const result = await Promise.race([
      startup,
      new Promise((resolve) => setTimeout(
        () => resolve({ ok: true, starting: true }),
        PREVIEW_API_START_WAIT_MS,
      )),
    ]);

    // Cold Docker/Next starts can outlive Cloudflare's request timeout. The
    // preview document already has a polling start page, so return its stable
    // URL while the in-flight-deduped startup continues in the background.
    if (result.starting) {
      return res.json({
        ok: true,
        status: 'starting',
        previewPath,
        reason: null,
        ...links,
      });
    }

    return res.json({
      ok: !!result.ok,
      status: result.ok ? 'ready' : 'unavailable',
      previewPath: result.ok ? previewPath : null,
      reason: result.reason || null,
      ...links,
      ...(result.ok ? {} : { previewUrl: null, previewExpiresAt: null }),
    });
  } catch (err) {
    log.error('preview ensure failed', { sessionId: req.params.sessionId, error: err.message });
    res.status(500).json({ error: 'Failed to start preview' });
  }
});

/**
 * @openapi
 * /api/v1/builds/{sessionId}/preview:
 *   delete:
 *     summary: Release a build preview
 *     description: Stops the active preview process without deleting the project. Opening the preview again starts it on demand.
 *     tags: [Builds]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Preview resources released
 *       404:
 *         description: Session not found or not owned by the caller
 */
router.delete('/api/v1/builds/:sessionId/preview', requireApiKey({ scopes: ['builds:read'] }), async (req, res) => {
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;

  await stopServer(session.projectId);
  return res.json({ ok: true, status: 'released' });
});

router.get('/api/v1/builds/:sessionId/events', requireApiKey({ scopes: ['builds:read'] }), async (req, res) => {
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  if (typeof res.flushHeaders === 'function') res.flushHeaders();

  const { status, terminal, terminalFields } = describeBuildState(session);
  const snapshot = recordBuildEvent(req.params.sessionId, 'snapshot', {
    sessionId: session.sessionId,
    projectId: session.projectId,
    status,
    filesCreated: buildProgressOf(session)?.filesCreated || terminal?.filesCreated || [],
    model: session.model,
    ...terminalFields,
  });

  const sinceId = typeof req.query.since === 'string' ? req.query.since : null;
  for (const event of getBuildEvents(req.params.sessionId, { sinceId })) {
    writeSseEvent(res, event);
  }
  if (snapshot && sinceId === snapshot.id) writeSseEvent(res, snapshot);

  const unsubscribe = subscribeBuildEvents(req.params.sessionId, (event) => {
    writeSseEvent(res, event);
  });
  const heartbeat = setInterval(() => {
    res.write(': heartbeat\n\n');
  }, 15_000);

  req.on('close', () => {
    clearInterval(heartbeat);
    unsubscribe();
    res.end();
  });
});

router.post('/api/v1/builds/:sessionId/cancel', requireApiKey({ scopes: ['builds:write'] }), async (req, res) => {
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;

  let stopped = stopBuild(req.params.sessionId, sessions);
  if (!stopped && (session.buildQueued || session.state === 'running')) {
    try {
      const cancelled = await cancelBuildJobs(req.params.sessionId);
      stopped = cancelled.active;
      if (!cancelled.active) {
        stopped = cancelPendingPipeline(session, Date.now(), { queuedBuild: true });
        await persistSession(req.params.sessionId);
        createSessionBuildEventSink(session).emit('stopped', {
          cause: 'user-cancelled', message: 'Build stopped by user.',
          preservePreview: Boolean(session.buildCompleted && session.projectId),
        });
      }
    } catch (error) {
      log.warn('Could not confirm queued cancellation', { sessionId: req.params.sessionId, error: error.message });
      return res.status(503).json({ error: 'cancel_unconfirmed', message: 'Could not confirm the queued build stopped. Retry cancellation.' });
    }
  }
  const persisted = stopped && !session.buildCompleted ? await persistCanceledBuildState(session) : false;
  recordBuildEvent(req.params.sessionId, stopped ? 'cancelled' : 'cancel-noop', {
    sessionId: req.params.sessionId,
    projectId: session.projectId,
    message: stopped ? 'Build stopped by user.' : 'No active build to stop.',
    persisted,
  });
  res.json({
    sessionId: req.params.sessionId,
    status: stopped ? 'cancelled' : 'idle',
    stopped,
    persisted,
    events: `/api/v1/builds/${req.params.sessionId}/events`,
  });
});

router.post('/api/v1/builds/:sessionId/retry', requireApiKey({ scopes: ['builds:write'] }), buildIdempotency, limitBuildCreation, async (req, res) => {
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;
  if (isBuildActive(session)) {
    return res.status(409).json({ error: 'Build already running' });
  }

  const normalized = normalizeBuildPrompt(req.body?.prompt, session.originalPrompt);
  if (normalized.error) return res.status(400).json({ error: normalized.error });

  // Same credit/lever preflight as POST /builds (launch T0.8): retry used to
  // skip it, letting cooldown, project-cap, and model-block verdicts be
  // re-probed for free.
  // Claim the session before the first await: a second call arriving while
  // the preflight runs must see this build as started.
  session.buildStartPending = true;
  let access;
  try {
    access = await preflightBuildAccess(req, session.model || DEFAULT_MODEL);
  } catch (err) {
    session.buildStartPending = false;
    throw err;
  }
  if (!access.allowed) {
    session.buildStartPending = false;
    return sendBuildAccessDenied(res, access);
  }

  startSessionBuild(session, normalized.prompt, 'retry-started', {
    trafficClass: isAuthorizedQaBuild(req) ? 'qa' : 'organic',
    keyReservation: access.keyReservation,
    followUpPrompt: req.body?.prompt ? normalized.prompt : null,
  });
  res.status(202).json({
    sessionId: req.params.sessionId,
    projectId: session.projectId,
    status: 'building',
    events: `/api/v1/builds/${req.params.sessionId}/events`,
  });
});

router.post('/api/v1/builds/:sessionId/resume', requireApiKey({ scopes: ['builds:write'] }), buildIdempotency, limitBuildCreation, async (req, res) => {
  const loaded = await loadCallerSession(req, req.params.sessionId);
  if (!loaded.session) return res.status(loaded.status).json(loaded.body);
  const { session } = loaded;

  if (isBuildActive(session)) {
    recordBuildEvent(req.params.sessionId, 'resume-attached', {
      sessionId: req.params.sessionId,
      projectId: session.projectId,
    });
    return res.json({
      sessionId: req.params.sessionId,
      projectId: session.projectId,
      status: 'building',
      events: `/api/v1/builds/${req.params.sessionId}/events`,
    });
  }

  const normalized = normalizeBuildPrompt(req.body?.prompt, session.originalPrompt);
  if (normalized.error) return res.status(400).json({ error: normalized.error });

  // Same preflight as POST /builds and /retry (launch T0.8).
  // Claim the session before the first await: a second call arriving while
  // the preflight runs must see this build as started.
  session.buildStartPending = true;
  let access;
  try {
    access = await preflightBuildAccess(req, session.model || DEFAULT_MODEL);
  } catch (err) {
    session.buildStartPending = false;
    throw err;
  }
  if (!access.allowed) {
    session.buildStartPending = false;
    return sendBuildAccessDenied(res, access);
  }

  startSessionBuild(session, normalized.prompt, 'resume-started', {
    trafficClass: isAuthorizedQaBuild(req) ? 'qa' : 'organic',
    keyReservation: access.keyReservation,
    followUpPrompt: req.body?.prompt ? normalized.prompt : null,
  });
  res.status(202).json({
    sessionId: req.params.sessionId,
    projectId: session.projectId,
    status: 'building',
    events: `/api/v1/builds/${req.params.sessionId}/events`,
  });
});

export default router;
