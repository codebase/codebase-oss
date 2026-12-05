import { buildRunFor } from './buildRun.js';

const PREVIEW_STEERING_TYPES = new Set(['runtime', 'promise', 'console', 'resource']);
/**
 * An error the live preview reports is steered only once the same error has
 * been reported this many times, this far apart. The workspace re-sends only
 * when the error set changes, so two reports are two different page states
 * that both threw it.
 */
const PREVIEW_STEERING_MIN_SIGHTINGS = 2;
const PREVIEW_STEERING_MIN_PERSIST_MS = 10_000;
const DEFAULT_MAX_QUEUE = 8;
const DEFAULT_DRAIN_LIMIT = 3;
const USER_STEER_MAX_QUEUE = 5;
const USER_STEER_MAX_CHARS = 4_000;

export function filterPreviewRuntimeErrors(errors) {
  if (!Array.isArray(errors)) return [];
  return errors
    .filter((error) => PREVIEW_STEERING_TYPES.has(error?.type))
    .slice(0, 10);
}

export function previewErrorSignature(errors) {
  return filterPreviewRuntimeErrors(errors)
    .slice(0, 5)
    .map((error) => [error.type, error.message, error.source, error.line, error.col].join(':'))
    .join('|')
    .slice(0, 1000);
}

function formatErrorLine(error) {
  const location = error.source
    ? ` (${error.source}${error.line ? `:${error.line}` : ''})`
    : '';
  return `- [${error.type}] ${error.message}${location}`;
}

export function formatPreviewRuntimeSteering(entry) {
  const errors = filterPreviewRuntimeErrors(entry?.errors);
  const lines = errors.slice(0, 5).map(formatErrorLine).join('\n');
  return [
    '[Preview runtime feedback]',
    '',
    'The preview iframe reported browser errors while this build is still running.',
    'Treat this as current evidence and make targeted source fixes before continuing.',
    'Do not ask the user to bridge or re-describe this error.',
    '',
    'Errors:',
    lines || '- No structured error details were captured.',
    '',
    'If the error is a missing script/chunk, inspect the source route/component that generated it. Do not run production builds for live-preview scaffolds just to clear dev-server cache.',
  ].join('\n');
}

export function formatUserSteering(entry) {
  return [
    '[User steering — apply on the next turn]',
    '',
    String(entry?.text || '').trim(),
    '',
    'Continue the current task; do not stop to ask the user to confirm.',
  ].join('\n');
}

function notifyDrain(session, items) {
  if (typeof session?.onSteeringChange === 'function') {
    try {
      session.onSteeringChange(getSteeringSnapshot(session), { reason: 'drained', items });
    } catch (err) {
      // Listener errors must not break the drain — swallow with a no-op.
      void err;
    }
  }
}

function notifyChange(session, reason) {
  if (typeof session?.onSteeringChange === 'function') {
    try {
      session.onSteeringChange(getSteeringSnapshot(session), { reason });
    } catch (err) {
      void err;
    }
  }
}

/**
 * Whether the live preview shows a finished tree. Static scaffolds reload the
 * preview on every write while the model is still writing, so a half-written
 * app throws missing-module and half-function errors that say nothing about
 * the app being built. The tree is stable once this build announced
 * preview-ready-early (nativeStream/readyEarly.js sets the run's
 * previewReadyEarlyAt). Between builds there is no run and nothing is stable.
 */
export function isPreviewTreeStable(session, run = buildRunFor(session)) {
  const readyAt = Number(run?.previewReadyEarlyAt || 0);
  const startedAt = Number(run?.startedAt || 0);
  return readyAt > 0 && readyAt >= startedAt;
}

/**
 * Count this report's errors against the build's sightings and return the
 * ones that have now persisted. Sightings belong to one build: a new run
 * start starts a fresh book.
 */
function recordPersistentPreviewErrors(session, errors, now) {
  const buildStartedAt = Number(buildRunFor(session)?.startedAt || 0);
  let book = session._previewErrorSightings;
  if (!book || book.buildStartedAt !== buildStartedAt) {
    book = { buildStartedAt, bySignature: {} };
    session._previewErrorSightings = book;
  }
  const persistent = [];
  for (const error of errors) {
    const signature = previewErrorSignature([error]);
    if (!signature) continue;
    const seen = book.bySignature[signature] || { firstAt: now, count: 0 };
    seen.count += 1;
    seen.lastAt = now;
    book.bySignature[signature] = seen;
    if (seen.count >= PREVIEW_STEERING_MIN_SIGHTINGS && now - seen.firstAt >= PREVIEW_STEERING_MIN_PERSIST_MS) {
      persistent.push({ error, signature });
    }
  }
  return persistent;
}

export function enqueuePreviewRuntimeSteering(session, errors, options = {}) {
  const { now = Date.now, maxQueue = DEFAULT_MAX_QUEUE } = options;
  const filtered = filterPreviewRuntimeErrors(errors);
  if (!session || filtered.length === 0) return { queued: false, reason: 'no-errors' };
  if (session.state !== 'running') return { queued: false, reason: 'not-running' };
  if (!isPreviewTreeStable(session)) return { queued: false, reason: 'preview-unstable' };

  const currentTime = now();
  const persistent = recordPersistentPreviewErrors(session, filtered, currentTime);
  if (persistent.length === 0) return { queued: false, reason: 'not-persistent' };

  // Each error signature is steered once per session: the model has seen it,
  // and the quality pass re-checks the tree itself.
  session._steeringSignatures ||= {};
  const fresh = persistent.filter(({ signature }) => !session._steeringSignatures[signature]);
  if (fresh.length === 0) return { queued: false, reason: 'duplicate' };

  const steered = fresh.slice(0, 5).map(({ error }) => error);
  const signature = previewErrorSignature(steered);
  session.steeringQueue ||= [];
  session.steeringQueue.push({
    kind: 'preview-runtime-error',
    at: currentTime,
    signature,
    errors: steered,
  });
  for (const entry of fresh) session._steeringSignatures[entry.signature] = currentTime;

  if (session.steeringQueue.length > maxQueue) {
    session.steeringQueue.splice(0, session.steeringQueue.length - maxQueue);
  }

  notifyChange(session, 'enqueued');
  return { queued: true, reason: 'queued', count: steered.length, signature };
}

export function enqueueUserSteering(session, text, options = {}) {
  const { now = Date.now, maxQueue = USER_STEER_MAX_QUEUE } = options;
  if (!session) return { queued: false, reason: 'no-session' };
  if (session.state !== 'running') return { queued: false, reason: 'not-running' };
  // Phase-safety: pi-mono #5. Steering is only meaningful when the
  // agent is in a turn or repair pass. Reject if the build-phase
  // state machine says otherwise. Conservative — phase holder is
  // optional during the rollout, so absent it we keep the legacy
  // session.state === 'running' check above.
  if (session.phase && typeof session.phase.canSteer === 'function' && !session.phase.canSteer()) {
    return { queued: false, reason: 'phase-unsafe', phase: session.phase.get() };
  }

  const trimmed = typeof text === 'string' ? text.trim() : '';
  if (!trimmed) return { queued: false, reason: 'empty' };
  if (trimmed.length > USER_STEER_MAX_CHARS) return { queued: false, reason: 'too-long' };

  session.steeringQueue ||= [];
  const userCount = session.steeringQueue.filter((entry) => entry.kind === 'user-steer').length;
  if (userCount >= maxQueue) return { queued: false, reason: 'queue-full', cap: maxQueue };

  const currentTime = now();
  const id = `steer-${currentTime}-${Math.random().toString(36).slice(2, 8)}`;
  session.steeringQueue.push({
    kind: 'user-steer',
    id,
    at: currentTime,
    text: trimmed,
  });

  notifyChange(session, 'enqueued');
  return { queued: true, reason: 'queued', id };
}

export function deleteSteeringEntry(session, id) {
  if (!session || !Array.isArray(session.steeringQueue) || !id) return false;
  const idx = session.steeringQueue.findIndex((entry) => entry.id === id);
  if (idx === -1) return false;
  session.steeringQueue.splice(idx, 1);
  notifyChange(session, 'deleted');
  return true;
}

export function getSteeringSnapshot(session) {
  if (!session || !Array.isArray(session.steeringQueue)) return [];
  return session.steeringQueue
    .filter((entry) => entry.kind === 'user-steer')
    .map((entry) => ({ id: entry.id, kind: entry.kind, text: entry.text, at: entry.at }));
}

export function drainSteeringMessages(session, options = {}) {
  const { limit = DEFAULT_DRAIN_LIMIT } = options;
  if (!session || !Array.isArray(session.steeringQueue) || session.steeringQueue.length === 0) {
    return [];
  }

  const remaining = [];
  const drained = [];
  let runtimeDrained = 0;

  for (const entry of session.steeringQueue) {
    if (entry.kind === 'user-steer') {
      drained.push(entry);
      continue;
    }
    if (entry.kind === 'preview-runtime-error' && runtimeDrained < limit) {
      drained.push(entry);
      runtimeDrained += 1;
      continue;
    }
    remaining.push(entry);
  }

  if (drained.length === 0) return [];
  session.steeringQueue = remaining;

  notifyDrain(session, drained);

  return drained.map((entry) => ({
    role: 'user',
    content: entry.kind === 'user-steer'
      ? formatUserSteering(entry)
      : formatPreviewRuntimeSteering(entry),
  }));
}
