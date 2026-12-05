/**
 * Quality baseline — the unresolved validation findings of the last
 * accepted build, reduced to stable signatures.
 *
 * A first build can be delivered with unresolved quality checks (see
 * build/partialSuccess.js). A later follow-up re-runs the same checks and
 * used to see those old findings as its own failures: it spent model repair
 * attempts on them and then rolled back a working change. Follow-ups are
 * judged only on the findings they introduce; findings whose signature is in
 * the baseline are reported, never repaired or rolled back for.
 *
 * A signature is the check kind plus one evidence line with its volatile
 * parts removed: preview URLs become their route, measured numbers (476px,
 * 1200ms, 3 elements) become '#'. The route and the element selector stay,
 * so the same overflow at a different width matches while the same kind of
 * defect on another route or element does not.
 *
 * The numbers the signature masks are kept beside it as the finding's
 * magnitude. A follow-up that makes a known defect materially worse (the
 * overflow grew from 476px to 1200px) introduced that regression: a finding
 * is pre-existing only while none of its measurements grew by more than
 * WORSE_RATIO over the recorded ones. Shrinking numbers always count as the
 * same or better. Baselines recorded without magnitudes match on signature.
 */
import { classifyUnresolvedWarnings } from '../build/partialSuccess.js';

export const QUALITY_BASELINE_VERSION = 1;
/** A measurement this much larger than the baseline's is a new finding. */
export const WORSE_RATIO = 1.25;
const MAX_SIGNATURES = 64;
const MAX_SIGNATURE_LENGTH = 300;

const BROWSER_CHECK_RE = /^Browser preview check failed: (browser-[a-z-]+)(?: — ([\s\S]*))?$/;
const URL_RE = /\bhttps?:\/\/[^\s'"<>]+/gi;
const URL_TRAILING_PUNCTUATION_RE = /[.,;:)\]]+$/;
// A measured number: standalone or with a unit, but never part of an
// identifier, a selector (#id, .class, :nth-child(3)) or a hyphenated name.
const VOLATILE_NUMBER_RE = /(^|[^\w#.:(-])\d+(?:\.\d+)?(?:px|ms|s|%|kb|mb)?(?![\w-])/gi;
const ROUTE_MARK = '\u0000';

function routeOf(url) {
  try {
    const parsed = new URL(url);
    const route = parsed.pathname.replace(/^\/preview\/[^/]+/, '') || '/';
    return `${route}${parsed.search}`;
  } catch {
    return '<url>';
  }
}

/**
 * One evidence line reduced to its signature and the measurements the
 * signature masks, in the order they appear.
 * @returns {{ signature: string, measurements: number[] }}
 */
function analyzeFindingLine(line) {
  const marked = String(line || '').replace(URL_RE, (match) => {
    const core = match.replace(URL_TRAILING_PUNCTUATION_RE, '');
    return `${ROUTE_MARK}${routeOf(core)}${ROUTE_MARK}${match.slice(core.length)}`;
  });
  const measurements = [];
  const signature = marked
    .split(ROUTE_MARK)
    // Odd segments are routes: their digits are identity (/items/2), not measurements.
    .map((segment, index) => (index % 2 === 1 ? segment : segment.replace(VOLATILE_NUMBER_RE, (match, lead) => {
      measurements.push(Number.parseFloat(match.slice(lead.length)));
      return `${lead}#`;
    })))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .slice(0, MAX_SIGNATURE_LENGTH);
  return { signature, measurements };
}

/**
 * @param {string} warning one validation warning, as validateAndRepair reports it
 * @returns {Array<{ signature: string, measurements: number[] }>} one entry per evidence line
 */
export function findingEvidence(warning) {
  const text = String(warning || '').trim();
  if (!text) return [];
  const browser = text.match(BROWSER_CHECK_RE);
  const [kind, lines] = browser
    ? [browser[1], String(browser[2] || '').split('\n')]
    : ['validation', [text]];
  const seen = new Set();
  const evidence = [];
  for (const line of lines) {
    const { signature, measurements } = analyzeFindingLine(line);
    if (!signature || seen.has(signature)) continue;
    seen.add(signature);
    evidence.push({ signature: `${kind}|${signature}`, measurements });
  }
  return evidence.length > 0 ? evidence : [{ signature: `${kind}|`, measurements: [] }];
}

/**
 * @param {string} warning one validation warning, as validateAndRepair reports it
 * @returns {string[]} one signature per evidence line
 */
export function findingSignatures(warning) {
  return findingEvidence(warning).map((entry) => entry.signature);
}

/** True when any measurement grew past WORSE_RATIO of the recorded one. */
function worsened(measurements, recorded) {
  if (!Array.isArray(recorded) || recorded.length !== measurements.length) return false;
  return measurements.some((value, index) => (
    recorded[index] > 0 ? value > recorded[index] * WORSE_RATIO : value > recorded[index]
  ));
}

/**
 * @param {string[]} warnings unresolved findings of the tree being accepted
 * @returns {{ version: number, signatures: string[], magnitudes: Record<string, number[]>, recordedAt: number }}
 */
export function qualityBaselineFrom(warnings = [], now = Date.now()) {
  const signatures = new Set();
  const measured = new Map();
  for (const warning of Array.isArray(warnings) ? warnings : []) {
    for (const { signature, measurements } of findingEvidence(warning)) {
      signatures.add(signature);
      if (measurements.length === 0) continue;
      // The same signature can be reported at several sizes in one build;
      // the largest is the one a follow-up must not exceed by WORSE_RATIO.
      const previous = measured.get(signature);
      measured.set(signature, previous && previous.length === measurements.length
        ? measurements.map((value, index) => Math.max(value, previous[index]))
        : measurements);
    }
  }
  const kept = [...signatures].slice(0, MAX_SIGNATURES);
  const magnitudes = {};
  for (const signature of kept) {
    if (measured.has(signature)) magnitudes[signature] = measured.get(signature);
  }
  return {
    version: QUALITY_BASELINE_VERSION,
    signatures: kept,
    magnitudes,
    recordedAt: now,
  };
}

/**
 * Split a follow-up's failing warnings into the ones the baseline already
 * had and the ones this change introduced. A warning is pre-existing only
 * when every one of its evidence lines is in the baseline and none of them
 * got materially worse than the baseline recorded.
 */
export function partitionByBaseline(warnings = [], baseline = null) {
  const usable = baseline?.version === QUALITY_BASELINE_VERSION && Array.isArray(baseline.signatures);
  const known = new Set(usable ? baseline.signatures : []);
  const magnitudes = usable && baseline.magnitudes && typeof baseline.magnitudes === 'object'
    ? baseline.magnitudes
    : {};
  const preExisting = [];
  const introduced = [];
  for (const warning of Array.isArray(warnings) ? warnings : []) {
    const evidence = findingEvidence(warning);
    const old = known.size > 0
      && evidence.length > 0
      && evidence.every(({ signature, measurements }) => (
        known.has(signature) && !worsened(measurements, magnitudes[signature])
      ));
    (old ? preExisting : introduced).push(warning);
  }
  return { preExisting, introduced };
}

/** Quality-note inputs for pre-existing findings carried by an accepted follow-up. */
export function preExistingQualityWarnings(warnings = []) {
  return classifyUnresolvedWarnings(warnings).notes;
}

/**
 * The baseline a finished, non-rolled-back build leaves behind. Only a
 * delivered tree's unresolved findings are recorded; a failed first build
 * records none, so its hard failures are never exempted later.
 */
export function nextQualityBaseline({ isFollowUp, deliverable, validationResult }, now = Date.now()) {
  if (!deliverable || !validationResult) return qualityBaselineFrom([], now);
  if (isFollowUp) return qualityBaselineFrom(validationResult.preExistingWarnings || [], now);
  return qualityBaselineFrom(validationResult.valid ? [] : validationResult.warnings, now);
}
