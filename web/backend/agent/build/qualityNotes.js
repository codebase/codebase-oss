/**
 * Quality notes — the stable typed contract between advisory QA telemetry
 * and the workspace UI (audit Tier 2).
 *
 * Design constraints (agreed, binding):
 * - A note NEVER changes the build verdict; the headline is always success.
 * - At most three high-confidence, actionable notes lead; everything else
 *   (and every low-confidence note) goes under `more`.
 * - Product language only — no gate codes or harness jargon in titles.
 * - Stable ids so the UI can measure dismissal and fix rates per note type;
 *   consistently useless note types get deleted, not tuned.
 * - The UI decouples from gate internals through this module: gates emit
 *   {code, evidence} soft warnings; only this file knows both vocabularies.
 */

export const QUALITY_NOTES_VERSION = 1;

// Codes that describe QA's own infrastructure, never the user's app.
const INTERNAL_CODES = new Set([
  'browser-audit-infra-error',
  'browser-smoke-incomplete',
]);

const NOTE_TYPES = {
  // Unresolved checks on a partially successful first build (see
  // partialSuccess.js). The app renders; these are what still needs work.
  'browser-runtime-error': {
    confidence: 'high',
    title: () => 'The app throws an error while running',
    fixHint: 'Fix the error in the evidence; it fires on load or when using the app, so what depends on it is broken.',
  },
  'browser-interaction-error': {
    confidence: 'high',
    title: () => 'Some buttons or forms may not respond yet',
    fixHint: 'Try the flagged controls and make each one do what its label says.',
  },
  'browser-viewport-overflow': {
    confidence: 'high',
    title: () => 'Parts of the layout overflow on phones or tablets',
    fixHint: 'Make the flagged sections wrap or stack at narrow widths.',
  },
  'browser-content-error': {
    confidence: 'high',
    title: () => 'Some sections still show unfinished content',
    fixHint: 'Replace the flagged placeholder or raw text with real content.',
  },
  'browser-resource-error': {
    confidence: 'high',
    title: (n) => (n === 1 ? 'One image or font failed to load' : `${n} images or fonts failed to load`),
    fixHint: 'Add the missing files or point the references at files that exist.',
  },
  'browser-external-resource-error': {
    confidence: 'high',
    title: (n) => (n === 1
      ? 'One external image or asset failed to load'
      : `${n} external images or assets failed to load`),
    fixHint: 'Replace the failing external assets or self-host them in the project.',
  },
  'browser-link-error': {
    confidence: 'high',
    title: (n) => (n === 1
      ? "One link doesn't lead anywhere yet"
      : `${n} links don't lead anywhere yet`),
    fixHint: 'Point each dead link at a real page or remove it.',
  },
  'browser-contrast-error': {
    confidence: 'high',
    title: () => 'Some text may be hard to read',
    fixHint: 'Increase the contrast between the flagged text and its background.',
  },
  'browser-a11y-error': {
    confidence: 'high',
    title: () => 'Some controls are missing labels for assistive technology',
    fixHint: 'Add accessible names to the flagged controls and images.',
  },
  'browser-layout-quality-error': {
    confidence: 'low',
    title: () => 'Some sections may look uneven at larger screen sizes',
    fixHint: 'Review the flagged sections for alignment and spacing.',
  },
  'browser-console-error': {
    confidence: 'low',
    title: () => 'The app logs errors in the browser console',
    fixHint: 'Review the logged errors; they may point at rough edges.',
  },
  'browser-interaction-unverified': {
    confidence: 'low',
    title: () => "We couldn't automatically verify one of the app's workflows",
    fixHint: 'Try the flagged workflow by hand to confirm it behaves as expected.',
  },
  'browser-intent-mismatch': {
    confidence: 'low',
    title: () => 'Part of the original request may not be covered yet',
    fixHint: 'Compare the app against the original request for missing pieces.',
  },
  'browser-seo-error': {
    confidence: 'low',
    title: () => 'Search engines may not preview this app well',
    fixHint: 'Add a page title and description.',
  },
  'browser-structure-error': {
    confidence: 'low',
    title: () => 'The page structure could be more standard',
    fixHint: 'Use a main landmark and one top-level heading.',
  },
  'browser-jsonld-error': {
    confidence: 'low',
    title: () => 'Structured data for search engines is missing or invalid',
    fixHint: 'Add or fix the JSON-LD metadata.',
  },
};

function evidenceCount(evidence) {
  return String(evidence || '').split('\n').map((line) => line.trim()).filter(Boolean).length;
}

/**
 * @param {Array<{code: string, evidence?: string}>} softWarnings
 * @returns {null | {
 *   version: number,
 *   headline: string,
 *   primary: Array<{id: string, code: string, confidence: string, title: string, evidence: string, fixHint: string}>,
 *   more: typeof primary,
 * }}
 */
export function buildQualityNotes(softWarnings = [], { headline = 'Your app is ready' } = {}) {
  const notes = [];
  for (const warning of softWarnings) {
    const code = String(warning?.code || '');
    if (!code || INTERNAL_CODES.has(code)) continue;
    const definition = NOTE_TYPES[code];
    if (!definition) continue;
    const evidence = String(warning?.evidence || '').trim();
    notes.push({
      id: code.replace(/^browser-/, 'note-'),
      code,
      confidence: definition.confidence,
      title: definition.title(Math.max(1, evidenceCount(evidence))),
      evidence,
      fixHint: definition.fixHint,
    });
  }
  if (notes.length === 0) return null;

  const high = notes.filter((note) => note.confidence === 'high');
  const low = notes.filter((note) => note.confidence !== 'high');
  return {
    version: QUALITY_NOTES_VERSION,
    headline,
    primary: high.slice(0, 3),
    more: [...high.slice(3), ...low],
  };
}

const REVIEW_NOTE_MAX = 6;
const REVIEW_TITLE_MAX = 110;

/**
 * Notes from the independent reviewer's ISSUES block (reviewSubagent.js), one
 * per bullet. The reviewer writes product-facing prose about the user's app,
 * which is the register these notes need; the first clause becomes the title
 * and the full line stays as evidence.
 */
export function buildReviewQualityNotes(review) {
  const lines = String(review?.issues || '')
    .split('\n')
    .map((line) => line.replace(/^\s*[-*•]\s*/, '').trim())
    .filter((line) => line && !/^none\b/i.test(line));
  if (lines.length === 0) return null;
  const notes = lines.slice(0, REVIEW_NOTE_MAX).map((line, index) => {
    const clause = line.split(/(?<=[.;:])\s+/)[0];
    const title = clause.length > REVIEW_TITLE_MAX ? `${clause.slice(0, REVIEW_TITLE_MAX - 1).trimEnd()}…` : clause;
    return {
      id: `note-review-${index + 1}`,
      code: 'review-finding',
      confidence: 'high',
      title,
      evidence: line,
      fixHint: 'Ask for this to be fixed, or check it by hand in the preview.',
    };
  });
  return {
    version: QUALITY_NOTES_VERSION,
    headline: 'Your app is ready. An independent review found a few things to check',
    primary: notes.slice(0, 3),
    more: notes.slice(3),
  };
}

/** Combine two note sets under the first's headline, keeping the primary cap. */
export function mergeQualityNotes(existing, extra) {
  if (!extra) return existing || null;
  if (!existing) return extra;
  const primary = [...(existing.primary || []), ...(extra.primary || [])];
  return {
    version: QUALITY_NOTES_VERSION,
    headline: existing.headline,
    primary: primary.slice(0, 3),
    more: [...primary.slice(3), ...(existing.more || []), ...(extra.more || [])],
  };
}

/**
 * Assemble the follow-up prompt for the user-initiated "Fix with AI" action.
 * The platform never runs this automatically — the user chooses the spend.
 */
export function qualityNotesFixPrompt(notes, noteIds = null) {
  if (!notes) return '';
  const selected = [...(notes.primary || []), ...(notes.more || [])]
    .filter((note) => !noteIds || noteIds.includes(note.id));
  if (selected.length === 0) return '';
  const sections = selected.map((note) => {
    const evidence = note.evidence ? `\nEvidence:\n${note.evidence}` : '';
    return `- ${note.title}${evidence}`;
  });
  return [
    'Please address these optional quality improvements found after the last build. Do not change unrelated behavior or redesign anything beyond what each item needs.',
    ...sections,
  ].join('\n');
}

function selectNotes(notes, noteIds) {
  return [...(notes?.primary || []), ...(notes?.more || [])]
    .filter((note) => !noteIds || noteIds.includes(note.id));
}

/** Gate codes behind the selected notes — the telemetry key for fix/dismiss. */
export function qualityNoteCodes(notes, noteIds = null) {
  return selectNotes(notes, noteIds).map((note) => note.code);
}

/**
 * Drop the selected notes from the session (all when noteIds is null) and
 * return the codes that were dismissed. Dismissal is the signal that a
 * check is noise for this scaffold — it feeds the same worklist as
 * advisory-check-fired.
 */
export function dismissQualityNotes(session, noteIds = null) {
  const notes = session?.qualityNotes;
  if (!notes) return [];
  const dismissed = qualityNoteCodes(notes, noteIds);
  const keep = (list) => (list || []).filter((note) => noteIds && !noteIds.includes(note.id));
  const primary = keep(notes.primary);
  const more = keep(notes.more);
  session.qualityNotes = primary.length + more.length > 0 ? { ...notes, primary, more } : null;
  return dismissed;
}
