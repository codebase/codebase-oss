import {
  anonymousBuildIdentifier,
  anonymousIpDayIdentifier,
  freeBuildsPerIpPerDay,
} from '../../lib/anonymousBuildIdentity.js';
import {
  checkBuildAllowed,
  isCreditSystemAvailable,
  releaseBuildReservation,
} from '../../services/creditService.js';
import { emitBuildEvent } from '../buildEventSink.js';
import { settleProjectStatus } from './convexProjectMutations.js';
import { persistBuildRuntimeIdle } from './terminalCompletion.js';

function isAnonymousSession(session) {
  return !session.userId || session.userId === 'anonymous' || session.userId.startsWith('anon_');
}

async function haltAnonymousBuild({ session, eventSink, message, errorType, reason }) {
  emitBuildEvent(eventSink, 'error', { message, errorType, ...(reason ? { reason } : {}) });
  emitBuildEvent(eventSink, 'done', { projectId: session.projectId, chatOnly: true });
  await persistBuildRuntimeIdle(session);
  return true;
}

async function runAnonymousBuildGate({ session, eventSink, log, isAnon }) {
  // Keyed on the server-signed anonymous cookie the connection presented
  // (ws/handler.js), never the browser-chosen anon_* id.
  const anonId = anonymousBuildIdentifier(session._anonCookieId);
  session._anonIdentifier = isAnon && !session.isQaSession ? anonId : null;

  if (!isAnon || session.isQaSession) {
    return false;
  }

  if (!anonId) {
    // Every WS upgrade is issued the cookie, so its absence means a browser
    // refusing cookies or a session restored without a live connection.
    // Neither gets an unmetered build.
    return haltAnonymousBuild({
      session,
      eventSink,
      message: 'Sign in to keep building.',
      errorType: 'auth_required',
      reason: 'anonymous-identity-missing',
    });
  }

  try {
    // One free build, then sign in (audit §10 #2). This is the only anonymous
    // allowance; the old 10-turn anonymous pool is gone (audit §4).
    const { canStartBuild } = await import('../../services/freeTurnService.js');
    const { allowed, reason } = await canStartBuild(anonId, {
      ipDayIdentifier: anonymousIpDayIdentifier(session._clientIp),
      ipDayLimit: freeBuildsPerIpPerDay(),
    });
    // The free tier is one complete build, then sign in (product audit
    // B3). This branch used to exempt 'first-build-consumed' — the exact
    // reason the gate returns once the free build is done — so anonymous
    // visitors kept building at real provider cost with no upper bound.
    // An unavailable check is also a refusal: an anonymous caller has
    // nothing to lose by waiting, and every build they run costs money.
    if (!allowed || reason === 'convex-unavailable') {
      const isInFlight = reason === 'build-already-in-progress';
      const message = reason === 'first-build-consumed'
        ? 'Your first build was free. Sign in to keep building — this project comes with you.'
        : reason === 'too-many-failures'
          ? 'Too many failed attempts. Sign in to continue.'
          : reason === 'ip-daily-cap'
            ? 'Free builds from this network are used up for today. Sign in to keep building.'
            : isInFlight
            ? 'Another build is still running — wait for it to finish before starting a new one.'
            : reason === 'convex-unavailable'
              ? 'Builds are temporarily unavailable. Please try again in a moment.'
              : 'Sign in to keep building.';
      emitBuildEvent(eventSink, 'error', {
        message,
        errorType: isInFlight ? 'rate_limited' : reason === 'convex-unavailable' ? 'service_unavailable' : 'auth_required',
        ...(reason ? { reason } : {}),
      });
      emitBuildEvent(eventSink, 'done', { projectId: session.projectId, chatOnly: true });
      await persistBuildRuntimeIdle(session);
      return true;
    }
    return false;
  } catch (err) {
    // Fail closed for anonymous callers: allowing here made every outage a
    // window of unmetered builds (B3).
    log.warn('Free build check failed — refusing anonymous build', { error: err.message });
    emitBuildEvent(eventSink, 'error', {
      message: 'Builds are temporarily unavailable. Please try again in a moment.',
      errorType: 'service_unavailable',
    });
    emitBuildEvent(eventSink, 'done', { projectId: session.projectId, chatOnly: true });
    await persistBuildRuntimeIdle(session);
    return true;
  }
  return false;
}

export const BILLING_UNAVAILABLE_MESSAGE =
  'Billing is temporarily unavailable. Please try again in a moment — you have not been charged.';

// The billing system is either not configured (probe returns false: no
// Convex, or plans never seeded — a dev machine) or configured and DOWN
// (probe throws after the client's retries). Only the first means "builds
// are free here". The second used to be treated the same way, so a Convex
// outage turned every signed-in build into a free one (T1.8). Now it is an
// outage: signed-in builds are refused with a clear message, nothing is
// charged, and inference already behaved this way.
async function resolveCreditSystemActive() {
  try {
    return { active: Boolean(await isCreditSystemAvailable()), outage: false };
  } catch (err) {
    return { active: false, outage: true, error: err };
  }
}

async function denyBuild({ session, eventSink, log, reason, errorType }) {
  session.lastBuildOutcome = {
    status: 'failed',
    reason: errorType,
    filesCreated: [],
    fileCount: 0,
    finishedAt: Date.now(),
    error: reason,
  };
  await settleProjectStatus(session, 'error', { log });
  emitBuildEvent(eventSink, 'error', { message: reason, errorType });
  emitBuildEvent(eventSink, 'done', {});
  await persistBuildRuntimeIdle(session);
  return true;
}

async function runCreditGate({ session, eventSink, log, isAnon, creditSystem }) {
  if (!session.userId || isAnon || session.isQaSession) return false;
  if (creditSystem.outage) {
    log.warn('Billing unavailable at build admission — refusing signed-in build', {
      userId: session.userId,
      error: creditSystem.error?.message,
    });
    return denyBuild({ session, eventSink, log, reason: BILLING_UNAVAILABLE_MESSAGE, errorType: 'billing_unavailable' });
  }
  if (!creditSystem.active) return false;

  let creditCheck;
  try {
    creditCheck = await checkBuildAllowed(session.userId, session.model, {
      reserveSessionId: session.sessionId,
    });
  } catch (err) {
    log.warn('Credit check failed — refusing signed-in build', { userId: session.userId, error: err.message });
    return denyBuild({ session, eventSink, log, reason: BILLING_UNAVAILABLE_MESSAGE, errorType: 'billing_unavailable' });
  }
  if (!creditCheck.allowed) {
    return denyBuild({ session, eventSink, log, reason: creditCheck.reason, errorType: 'credit_limit' });
  }
  session._buildReserved = true;
  return false;
}

export async function runBuildAccessGates({ session, eventSink, log }) {
  const isAnon = isAnonymousSession(session);

  const anonymousGateHalted = await runAnonymousBuildGate({
    session,
    eventSink,
    log,
    isAnon,
  });
  if (anonymousGateHalted) {
    return { halted: true, isAnon, creditSystemActive: false };
  }

  const creditSystem = await resolveCreditSystemActive();
  const creditGateHalted = await runCreditGate({
    session,
    eventSink,
    log,
    isAnon,
    creditSystem,
  });

  return {
    halted: creditGateHalted,
    isAnon,
    creditSystemActive: creditSystem.active,
  };
}

/**
 * A queued build's preparation threw. The build turn never started, so its
 * finally block will not settle the session: return the runtime to idle, end
 * the build for the client and free the credit reservation admission took.
 */
export async function abandonQueuedPreparation({ session, eventSink, error, abortCause, log }) {
  delete session._queuedAccess;
  delete session._queuedBaseline;
  const cancelled = abortCause?.code === 'user-cancelled';
  log?.[cancelled ? 'info' : 'error']?.(cancelled ? 'Queued build cancelled' : 'Queued build preparation failed', {
    sessionId: session.sessionId,
    error: error?.message,
  });
  if (session._buildReserved) {
    session._buildReserved = false;
    await releaseBuildReservation(session.userId, session.sessionId).catch((err) => {
      log?.warn?.('Build reservation release failed', { sessionId: session.sessionId, error: err?.message });
    });
  }
  session.lastBuildOutcome = {
    status: cancelled ? 'cancelled' : 'failed',
    reason: cancelled ? 'user-cancelled' : 'preparation-failed',
    filesCreated: [],
    fileCount: 0,
    finishedAt: Date.now(),
    ...(cancelled ? {} : { error: error?.message || 'Build preparation failed' }),
  };
  if (cancelled) {
    emitBuildEvent(eventSink, 'stopped', {
      cause: 'user-cancelled', message: 'Build stopped by user.',
      preservePreview: Boolean(session.buildCompleted && session.projectId),
    });
  } else {
    emitBuildEvent(eventSink, 'error', {
      message: 'The build could not be prepared. Please try again.',
      errorType: 'preparation_failed',
    });
    emitBuildEvent(eventSink, 'done', { projectId: session.projectId, qaFailed: true });
  }
  await persistBuildRuntimeIdle(session);
}
