/**
 * Work a build finishes after its `done` event: the completion summary, image
 * generation, persistence and the advisory review. None of it changes the
 * verdict or the bill, so none of it should hold the user's `done`.
 *
 * One tail per session. A new build turn aborts the previous tail before it
 * touches the tree (buildRuntimeState.markBuildStarted), so a review fix or an
 * image rewrite can never land on top of the next turn's edits.
 */
const tails = new WeakMap();

export function startPostDoneTail(session, run, { log } = {}) {
  if (!session) return Promise.resolve();
  abortPostDoneTail(session);
  const controller = new AbortController();
  const entry = { controller, promise: null, summary: null };
  // Start synchronously: the work registers its signal and summary before
  // the caller's next statement, so an abort or a waiter can never miss it.
  entry.promise = (async () => { await run(controller.signal, entry); })()
    .catch((err) => {
      if (controller.signal.aborted) return;
      log?.warn?.('post-done tail failed', { sessionId: session.sessionId, error: err?.message });
    })
    .finally(() => {
      if (tails.get(session) === entry) tails.delete(session);
    });
  tails.set(session, entry);
  return entry.promise;
}

/** Stop the running tail (the next build turn owns the tree now). */
export function abortPostDoneTail(session) {
  const entry = session ? tails.get(session) : null;
  if (!entry) return false;
  entry.controller.abort();
  tails.delete(session);
  return true;
}

/** Resolves when the session's current tail has finished (immediately when none). */
export function postDoneTailSettled(session) {
  return tails.get(session)?.promise ?? Promise.resolve();
}

/**
 * The tail publishes its completion summary here so a headless API caller can
 * wait a few seconds for the real sentence instead of the fallback line.
 */
export function publishPostDoneSummary(entry, promise) {
  if (entry) entry.summary = promise;
}

export async function awaitPostDoneSummary(session, { timeoutMs = 15_000 } = {}) {
  const entry = session ? tails.get(session) : null;
  if (!entry?.summary) return null;
  let timer;
  try {
    return await Promise.race([
      entry.summary.catch(() => null),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
