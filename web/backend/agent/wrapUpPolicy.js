/**
 * Soft wrap-up policy for a build's model stream.
 *
 * The hard build deadline (buildDeadline.js: 20 min wall clock, 5 min idle)
 * is a failure path: the stream aborts and a salvage pass tries to rescue
 * whatever was written. A healthy build finishes in a few minutes, so a build
 * still running well past that is usually polishing or re-writing working
 * files. The governor uses these limits to ask once for a finish (stop adding
 * scope, make it run, end), and to end the stream through the normal
 * completion path if the model keeps going for `graceMs` after that nudge.
 *
 * Triggers (whichever comes first, after the first file write):
 *   - elapsed model time ≥ softMs
 *   - distinct files written ≥ fileBudget
 *   - the governor's stall counter (one rule: text-only, finish-check,
 *     no-progress, stopped-early) ≥ nudgeBudget
 *
 * Env overrides (read per build so operators can tune without a deploy):
 *   BUILD_WRAP_UP_ENABLED=0            turn the policy off
 *   BUILD_WRAP_UP_SOFT_MS              first-build soft limit (default 7 min)
 *   BUILD_WRAP_UP_FOLLOW_UP_SOFT_MS    follow-up soft limit (default 4 min)
 *   BUILD_WRAP_UP_GRACE_MS             time allowed after the nudge (default 2 min)
 *   BUILD_WRAP_UP_FILE_BUDGET          distinct files written (default: 1.5× the
 *                                      first-build file budget for first builds,
 *                                      see firstBuildBudget.js; 40 for follow-ups)
 *   BUILD_WRAP_UP_NUDGE_BUDGET         stall nudges before wrap-up (default 4)
 */
import { flag } from '../lib/env.js';
import { isGameScaffold } from '../services/scaffoldResolver.js';
import {
  FIRST_BUILD_BUDGET_DEFAULTS,
  resolveFirstBuildBudget,
  wrapUpFileBudgetFor,
} from './firstBuildBudget.js';

const MIN = 60_000;

export const WRAP_UP_DEFAULTS = Object.freeze({
  initial: Object.freeze({
    softMs: 7 * MIN, graceMs: 2 * MIN, fileBudget: wrapUpFileBudgetFor(FIRST_BUILD_BUDGET_DEFAULTS), nudgeBudget: 4,
  }),
  followUp: Object.freeze({ softMs: 4 * MIN, graceMs: 2 * MIN, fileBudget: 40, nudgeBudget: 4 }),
});

export const WRAP_UP_NUDGE =
  `Wrap up now. This build has run long enough — stop adding features, screens, or polish. ` +
  `Make sure the app you already wrote runs: fix only a real error that would break the preview, ` +
  `with at most one or two targeted edits. Do not rewrite working files. ` +
  `Then finish now with a one-sentence summary; the platform will build and check the app.`;

function positiveInt(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/**
 * Resolve the wrap-up limits for one build, or null when the policy is off.
 * Game scaffolds already carry a tighter execution budget in the governor.
 */
export function resolveWrapUpPolicy({ isFollowUp = false, scaffoldId = null } = {}) {
  if (!flag('BUILD_WRAP_UP_ENABLED', true)) return null;
  if (isGameScaffold(scaffoldId)) return null;
  const base = isFollowUp ? WRAP_UP_DEFAULTS.followUp : WRAP_UP_DEFAULTS.initial;
  return {
    softMs: positiveInt(isFollowUp ? 'BUILD_WRAP_UP_FOLLOW_UP_SOFT_MS' : 'BUILD_WRAP_UP_SOFT_MS', base.softMs),
    graceMs: positiveInt('BUILD_WRAP_UP_GRACE_MS', base.graceMs),
    fileBudget: positiveInt(
      'BUILD_WRAP_UP_FILE_BUDGET',
      isFollowUp ? base.fileBudget : wrapUpFileBudgetFor(resolveFirstBuildBudget()),
    ),
    nudgeBudget: positiveInt('BUILD_WRAP_UP_NUDGE_BUDGET', base.nudgeBudget),
  };
}
