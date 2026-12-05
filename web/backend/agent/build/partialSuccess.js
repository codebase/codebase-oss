/**
 * Partial success — a first build that builds and previews, where some
 * browser quality checks still fail after repair.
 *
 * Only hard failures (no build, no preview, a crashing page) fail a build.
 * Everything else is delivered with notes the user can act on: throwing
 * away a mostly working first app with no summary helped nobody.
 *
 * A runtime error on a page that still rendered is delivered too, but as a
 * failure the user is told about, never as "ok": the app is there to look
 * at, and the note, the headline and the status API all say it throws.
 */

const BROWSER_CHECK_RE = /^Browser preview check failed: (browser-[a-z-]+)(?: — ([\s\S]*))?$/;

/** Browser gate reasons that describe quality gaps in a page that renders. */
const SOFT_REASONS = new Set([
  'browser-interaction-error',
  'browser-layout-quality-error',
  'browser-content-error',
]);

/** A missing image, font, or media file degrades a page; a missing script can break it. */
const COSMETIC_RESOURCE_LINE_RE = /^\d{3}\s+(?:image|font|media)\b/i;

/**
 * The content audit's blank-page findings, which the runtime gate carries
 * beside the error (qa/gates.js). With one of these the error is the crash
 * that blanked the page; without, the page rendered and the error is a
 * defect in it.
 */
const BLANK_PAGE_LINE_RE = /^blank (?:or nearly empty route|content area) at /i;

function evidenceLines(evidence) {
  return String(evidence || '').split('\n').map((line) => line.trim()).filter(Boolean);
}

function isSoftResourceFailure(evidence) {
  const lines = evidenceLines(evidence);
  return lines.length > 0 && lines.every((line) => COSMETIC_RESOURCE_LINE_RE.test(line));
}

function isRenderedPageRuntimeFailure(evidence) {
  const lines = evidenceLines(evidence);
  return lines.length > 0 && !lines.some((line) => BLANK_PAGE_LINE_RE.test(line));
}

/**
 * @param {string[]} warnings unresolved validation warnings of the delivered tree
 * @returns {{ partial: boolean, notes: Array<{ code: string, evidence: string }> }}
 */
export function classifyUnresolvedWarnings(warnings = []) {
  const list = (Array.isArray(warnings) ? warnings : []).map((w) => String(w || '').trim()).filter(Boolean);
  if (list.length === 0) return { partial: false, notes: [] };
  const notes = [];
  for (const warning of list) {
    const match = warning.match(BROWSER_CHECK_RE);
    if (!match) return { partial: false, notes: [] };
    const [, code, evidence = ''] = match;
    const soft = SOFT_REASONS.has(code)
      || (code === 'browser-resource-error' && isSoftResourceFailure(evidence))
      || (code === 'browser-runtime-error' && isRenderedPageRuntimeFailure(evidence));
    if (!soft) return { partial: false, notes: [] };
    // Viewport overflow shares its gate code with the advisory layout note;
    // give the unresolved hard version its own note type.
    notes.push({
      code: code === 'browser-layout-quality-error' ? 'browser-viewport-overflow' : code,
      evidence: evidence.trim(),
    });
  }
  return { partial: true, notes };
}

function runtimeNote(notes) {
  return (Array.isArray(notes) ? notes : []).find((note) => note?.code === 'browser-runtime-error') || null;
}

/** The quality-notes headline for a partial delivery: a throwing app is never "ready". */
export function partialSuccessHeadline(notes) {
  return runtimeNote(notes)
    ? 'Your app renders, but it throws an error that still needs fixing'
    : 'Your app is ready, with a few things still to fix';
}

/**
 * The failure record a partial delivery leaves on the session when the app
 * still throws, so the status API and the next follow-up's context name it.
 * Null when the notes are quality gaps only.
 */
export function unresolvedDeliveryFailure(notes, now = Date.now()) {
  const note = runtimeNote(notes);
  if (!note) return null;
  const [firstLine = ''] = evidenceLines(note.evidence);
  return {
    reason: 'runtime-error-unresolved',
    hint: `The app renders but throws an error QA could not repair: ${firstLine.slice(0, 300)}`,
    at: now,
  };
}
