import { buildTimelineOf } from '../buildRun.js';

/**
 * Phase timing lands on the build run's timeline while a build is in flight
 * (the queued admission timeline before the run exists, the last published
 * one afterwards). `session` also supplies the phase metadata.
 */
export function startBuildTimelinePhase(session, phase, meta = {}) {
  const timeline = buildTimelineOf(session);
  if (!timeline || typeof timeline.start !== 'function') {
    return null;
  }
  return timeline.start(phase, {
    projectType: session.projectType,
    scaffoldId: session.scaffoldId,
    ...meta,
  });
}

export function finishBuildTimelinePhase(endPhase, meta = {}) {
  if (typeof endPhase !== 'function') return null;
  return endPhase(meta);
}

export function emitBuildTimeline(session, sendAll, terminal = {}) {
  const phases = buildTimelineOf(session)?.snapshot?.() || [];
  if (phases.length === 0) return;
  sendAll('build-timeline', {
    projectId: session.projectId,
    phases,
    ...terminal,
  });
}
