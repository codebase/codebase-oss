/**
 * Build workflow policy — which tool surface and planning path a project's
 * scaffold runs on. Every answer comes from the scaffold's manifest
 * (`workflow`, via services/scaffoldRegistry.js):
 *
 *   - mode 'direct': the model edits immediately; planning and task tools are
 *     withheld and a green `codebase:check` ends the first build.
 *   - prebuildPlan: whether the Q&A phase writes a plan before the first
 *     build (a direct build that still gets a plan is the vanilla pair).
 *   - boundedFirstBuild: the first build runs on the bounded tool surface
 *     that excludes task bookkeeping. It is treated as taskless here too,
 *     otherwise the backend seeds three synthetic tasks that the model has no
 *     tool available to advance.
 */
import { workflowOf } from './scaffoldRegistry.js';

const DIRECT_BUILD_BLOCKED_TOOLS = new Set([
  'propose_plan',
  'task_create',
  'task_update',
  'task_list',
]);

/** A direct-mode scaffold whose first build also skips the pre-build plan. */
export function isDirectInitialScaffold(scaffoldId) {
  const workflow = workflowOf(scaffoldId);
  return Boolean(workflow && workflow.mode === 'direct' && !workflow.prebuildPlan);
}

/** The first build gets no task bookkeeping: direct mode or a bounded first build. */
export function isDirectInitialBuild({ session = {}, isFollowUp = false } = {}) {
  if (isFollowUp) return false;
  const workflow = workflowOf(session.scaffoldId);
  return Boolean(workflow && (workflow.mode === 'direct' || workflow.boundedFirstBuild));
}

export function isDirectBuild({ session = {} } = {}) {
  return workflowOf(session.scaffoldId)?.mode === 'direct';
}

/** The bounded first-build contract, or null when the scaffold has none. */
export function boundedFirstBuildOf(scaffoldId) {
  return workflowOf(scaffoldId)?.boundedFirstBuild ?? null;
}

export function directBuildToolDecision({ session = {} } = {}, toolCall = {}) {
  if (!isDirectBuild({ session })) return null;
  if (!DIRECT_BUILD_BLOCKED_TOOLS.has(toolCall.name)) return null;
  return {
    allow: false,
    reason: 'direct-build',
    message: 'This build uses direct execution. Edit the requested app now; planning and task bookkeeping are unavailable.',
  };
}
