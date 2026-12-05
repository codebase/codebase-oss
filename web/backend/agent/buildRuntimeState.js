import { BuildPhase, createBuildPhase } from './buildPhase.js';
import { createLogger } from '../lib/logger.js';
import { abortPostDoneTail } from './nativeStream/postDoneTail.js';

const log = createLogger('BuildRuntimeState');

function ensurePhase(session) {
  if (!session.phase || typeof session.phase.get !== 'function') {
    session.phase = createBuildPhase();
  }
  return session.phase;
}

function safeTransition(session, target, reason) {
  const phase = ensurePhase(session);
  const from = phase.get();
  if (from === target) return true;
  try {
    phase.transition(target, { reason });
    return true;
  } catch {
    // An illegal transition means some code path's mental model of the build
    // lifecycle is wrong — exactly the bug class the machine exists to catch.
    // Tolerant (don't break production builds over bookkeeping), but LOUD and
    // counted per session so tests and log review can see it.
    session._phaseViolations = (session._phaseViolations || 0) + 1;
    log.warn('Illegal build-phase transition', {
      sessionId: session.sessionId,
      from,
      to: target,
      reason,
      violations: session._phaseViolations,
    });
    return false;
  }
}

/**
 * Public phase transition for modules outside this file (repair loop,
 * compaction, gates). Same tolerance/telemetry semantics as the lifecycle
 * markers — single seam for all phase writes.
 */
export function transitionPhase(session, target, reason) {
  if (!session) return false;
  return safeTransition(session, target, reason);
}

export function markBuildQueued(session, message = 'Build queued — starting shortly...', queueStatus = {}) {
  if (!session) return;
  session.state = 'running';
  session.buildQueued = queueStatus.queued !== false;
  const queueFields = {};
  if (Number.isFinite(queueStatus.position)) queueFields.queuePosition = queueStatus.position;
  if (Number.isFinite(queueStatus.queueDepth)) queueFields.queueDepth = queueStatus.queueDepth;
  if (Number.isFinite(queueStatus.estimatedWaitSeconds)) {
    queueFields.estimatedWaitSeconds = queueStatus.estimatedWaitSeconds;
  }
  session.buildProgress = {
    ...(session.buildProgress || {}),
    ...queueFields,
    lastStep: message,
    filesCreated: session.buildProgress?.filesCreated || [],
    turn: session.buildProgress?.turn || 0,
  };
  safeTransition(session, BuildPhase.TURN, 'build-queued');
}

export function markBuildStarted(session) {
  if (!session) return;
  // The previous build's post-done work (summary, images, advisory review)
  // must not keep editing a tree this turn is about to own.
  abortPostDoneTail(session);
  session.state = 'running';
  session.buildQueued = false;
  // Authoritative build start — sent on session-restore so a reconnecting
  // client resumes the progress orb from the ORIGINAL start instead of the
  // reconnect moment (which made a still-running build look restarted).
  session.buildStartedAt = Date.now();
  // Clear the previous run's terminal marker so status doesn't report a stale
  // 'completed'/'failed' for the new build (see the v1 builds status endpoint).
  // Everything else per build (progress, verdict, guard counters, accounting)
  // starts fresh on the new BuildRun; its finalize() publishes the verdict.
  session.lastBuildOutcome = null;
  // The backend latch answers "has THIS build already lost its backend", so a
  // dead backend in one build must not strip backend tools from every later
  // follow-up.
  session.backendUnavailable = undefined;
  safeTransition(session, BuildPhase.TURN, 'build-started');
}

export function markBuildRuntimeIdle(session) {
  if (!session) return;
  session.state = 'idle';
  session.buildQueued = false;
  session.buildProgress = null;
  safeTransition(session, BuildPhase.IDLE, 'build-idle');
}
