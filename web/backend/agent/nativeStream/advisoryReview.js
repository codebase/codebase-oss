/**
 * Independent review, after `done`, as advice.
 *
 * The model loop registers the review it would have run inline (the fresh
 * read-only reviewer plus one bounded fix pass, with the build's provider,
 * conversation and tools); the post-done tail picks it up once the build is
 * delivered. Whatever the reviewer finds reaches the user as quality notes or
 * as at most one patch commit that reloads the preview. It blocks nothing,
 * changes no verdict, and a fix that does not build is reverted.
 *
 * `ops` is injected so this stays a plain orchestration:
 *   review()            → { verdict, issues, raw } | null
 *   captureBaseline()   → opaque; restoreBaseline(baseline) puts the tree back
 *   captureTree()       → opaque; findChanges(before) → changed paths
 *   runFixLoop({ issues, signal }) → { fileCount } | null
 *   verify()            → { ok, error? }   (the scaffold's build or typecheck)
 *   commit(message)
 */
import { buildReviewQualityNotes, mergeQualityNotes } from '../build/qualityNotes.js';

const scheduled = new WeakMap();

export function scheduleAdvisoryReview(session, ops) {
  if (session && ops) scheduled.set(session, ops);
}

export function takeAdvisoryReview(session) {
  const ops = session ? scheduled.get(session) : null;
  if (ops) scheduled.delete(session);
  return ops || null;
}

export const REVIEW_PATCH_COMMIT_MESSAGE = 'review: address independent review findings';

export async function runAdvisoryReview({ session, projectId, sendAll, log, signal, ops }) {
  const step = (message, extra = {}) => sendAll('quality-pass', {
    projectId, phase: 'step', step: 'review', background: true, message, ...extra,
  });
  step('Reviewing the build…');
  const review = await ops.review({ signal });
  if (!review || signal?.aborted) return { verdict: review?.verdict || null, outcome: 'skipped' };
  log?.info?.('Advisory review verdict', {
    sessionId: session.sessionId,
    verdict: review.verdict,
    turns: review.metrics?.turns || 0,
  });
  if (review.verdict === 'PASS') {
    step('Independent review passed.', { verdict: 'PASS' });
    return { verdict: 'PASS', outcome: 'passed' };
  }
  step(`Review found issues (${review.verdict.toLowerCase()}) — applying a bounded fix.`, {
    verdict: review.verdict,
    issues: review.issues,
  });

  const baseline = await ops.captureBaseline();
  const before = await ops.captureTree();
  let fixed = null;
  try {
    fixed = await ops.runFixLoop({ issues: review.issues || review.raw, signal });
  } catch (err) {
    if (!signal?.aborted) {
      log?.warn?.('Advisory review fix pass failed', { sessionId: session.sessionId, error: err?.message });
    }
  }
  const changed = await ops.findChanges(before);
  if (signal?.aborted || !fixed || changed.length === 0) {
    // Half an edit is worse than the delivered app: put the tree back.
    if (changed.length > 0) await ops.restoreBaseline(baseline);
    if (signal?.aborted) return { verdict: review.verdict, outcome: 'aborted' };
    return publishNotes({ session, review, sendAll, step, outcome: 'notes' });
  }

  const verified = await ops.verify();
  if (!verified?.ok) {
    await ops.restoreBaseline(baseline);
    log?.warn?.('Advisory review fix did not build; delivered app kept', {
      sessionId: session.sessionId,
      error: verified?.error,
    });
    step('The review fix did not build, so the delivered app was kept.', { verdict: review.verdict });
    return publishNotes({ session, review, sendAll, step, outcome: 'notes' });
  }

  await ops.commit(REVIEW_PATCH_COMMIT_MESSAGE);
  sendAll('preview-reload', { projectId, reason: 'review-patch', files: changed });
  step(`Applied review fixes to ${changed.length} file${changed.length === 1 ? '' : 's'}.`, {
    verdict: review.verdict,
    patched: true,
    files: changed,
  });
  log?.info?.('Advisory review patch applied', { sessionId: session.sessionId, files: changed });
  return { verdict: review.verdict, outcome: 'patched', files: changed };
}

function publishNotes({ session, review, sendAll, step, outcome }) {
  const notes = mergeQualityNotes(session.qualityNotes, buildReviewQualityNotes(review));
  if (notes) {
    session.qualityNotes = notes;
    sendAll('quality-notes', notes);
  }
  step('Review notes added.', { verdict: review.verdict });
  return { verdict: review.verdict, outcome, notes: Boolean(notes) };
}
