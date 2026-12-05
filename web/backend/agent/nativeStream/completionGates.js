import { flag } from '../../lib/env.js';

/**
 * Whether a finished build earns the independent review, kept pure so it can
 * be tested without a provider. The review is advisory and runs after `done`
 * (advisoryReview.js): the deterministic build, browser QA and repair are the
 * hard gate, and the reviewer is the one judge that did not write the code.
 */

export const REVIEW_SUBAGENT_DEFAULT = true;
/** Fewer files than this is a tweak, not a build worth a review pass. */
export const REVIEW_MIN_FILES = 3;
/** The bounded fix pass the review may trigger. It patches; it never rebuilds. */
export const REVIEW_FIX_MAX_TURNS = 10;

/**
 * A build the governor wrapped up (wrapUpPolicy.js) already ran past its soft
 * time budget; another model pass would spend the minutes the wrap-up saved.
 */
function wrappedUp(result) {
  return String(result?.doneEvent?.completionReason || '').startsWith('wrap-up');
}

function completedFreshBuild({ result, isFollowUp, aborted, projectDir }) {
  return !aborted
    && !isFollowUp
    && result?.doneEvent?.reason === 'complete'
    && !wrappedUp(result)
    && Boolean(projectDir);
}

export function shouldReviewAfterDone(ctx) {
  return flag('REVIEW_SUBAGENT', REVIEW_SUBAGENT_DEFAULT)
    && completedFreshBuild(ctx)
    && (ctx.result?.fileCount || 0) >= REVIEW_MIN_FILES;
}
