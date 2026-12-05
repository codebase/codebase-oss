import { markBuildRuntimeIdle } from '../agent/buildRuntimeState.js';

export function isPipelineCancelled(session) {
  return Boolean(session?.pipelineCancelledAt);
}

export function beginPendingPipeline(session, now = Date.now()) {
  if (!session) return;
  session.pendingPipelineAt = now;
}

export function finishPendingPipeline(session) {
  if (!session) return;
  session.pendingPipelineAt = null;
}

export function cancelPendingPipeline(session, now = Date.now(), { queuedBuild = false } = {}) {
  if (!session) return false;

  // A follow-up remains a pending pipeline while it prepares context or
  // compacts chat history. During that window the previous successful build
  // is still marked completed, but Stop must cancel the new request rather
  // than reject it as inactive.
  const hasPendingPipeline = Number.isFinite(session.pendingPipelineAt);
  if (!hasPendingPipeline && !queuedBuild && (session.buildCompleted || session.lastBuildOutcome)) return false;

  const preserveCompletedBuild = Boolean(session.buildCompleted);

  session.pipelineCancelledAt = now;
  markBuildRuntimeIdle(session);
  session.currentPlan = null;
  session.qaHistory = [];
  session.questionHistory = [];
  session.questionCount = 0;
  session.lastQuestion = null;
  if (!preserveCompletedBuild || hasPendingPipeline || queuedBuild) {
    session.lastBuildOutcome = {
      status: 'cancelled',
      filesCreated: [],
      fileCount: 0,
      finishedAt: now,
    };
  }
  return true;
}

export function resumePendingPipeline(session) {
  if (!session) return;
  session.pipelineCancelledAt = null;
  session.pendingPipelineAt = null;
}
