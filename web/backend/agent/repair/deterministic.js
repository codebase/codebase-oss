/**
 * Deterministic repair dispatch: match build/QA evidence against the known
 * framework fixers and apply the first one that changes the tree.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { createLogger } from '../../lib/logger.js';
import { getScaffold } from '../../services/scaffoldRegistry.js';
import { effectiveProjectType } from './checks.js';
import { buildRunFor } from '../buildRun.js';
import {
  HYDRATION_MISMATCH_RE,
  TEXT_HYDRATION_MISMATCH_RE,
  repairPreviewPathnameHydration,
  repairNextTextHydration,
  PRERENDER_EXPORT_CRASH_RE,
  ACTIONABLE_PRERENDER_RE,
  POSTCSS_PLUGINS_ERR_RE,
  repairPostcssConfig,
  repairPrerenderCrash,
  repairNextErrorBoundaryClientDirective,
} from './nextReactFixes.js';
import {
  KAPLAY_UNSUPPORTED_CIRCLE_AREA_RE,
  repairDuplicateKaplayComponentRadius,
  repairInvalidKaplayFitScale,
  repairUnsupportedKaplaySolidComponents,
  repairUnsupportedKaplayDrawRectSizeOptions,
  repairKaplayMissingOnClickArea,
  repairKaplayCircleAreas,
  repairKaplayRgba,
  repairKaplayCurveObjects,
} from './kaplayFixes.js';

const log = createLogger('BuildRepairLoop');

const scaffoldDependencyCache = new Map();

/**
 * Whether the scaffold a project was cloned from declares `name` in its
 * package.json. A fixer that restores a scaffold-owned config must only run
 * where the scaffold ships that dependency, or it would inject it.
 */
function scaffoldShipsDependency(scaffoldId, name) {
  const entry = getScaffold(scaffoldId);
  if (!entry) return false;
  const key = `${entry.id}\0${name}`;
  if (scaffoldDependencyCache.has(key)) return scaffoldDependencyCache.get(key);
  let ships = false;
  try {
    const pkg = JSON.parse(readFileSync(path.join(entry.scaffoldRoot, 'package.json'), 'utf-8'));
    ships = Boolean(pkg.dependencies?.[name] || pkg.devDependencies?.[name]);
  } catch { /* no package.json: ships nothing */ }
  scaffoldDependencyCache.set(key, ships);
  return ships;
}

/**
 * Deterministic build repair for known-and-reliably-fixable failures, run
 * before the model repair turn — these have opaque/minified errors the model
 * can't reliably fix. Handles the Next static-export prerender crash
 * (force-dynamic), a nuked Tailwind PostCSS config (restore plugins), and a
 * null-property-access browser crash (optional-chain the access).
 * Returns { applied, file, note } so the caller can skip the model turn.
 */
export async function tryDeterministicBuildRepair({ session = {}, run = buildRunFor(session), projectDir, warnings = [] } = {}) {
  if (!projectDir) return { applied: false };
  const haystack = [String(run?.verdict.lastBuildError || ''), ...warnings.map((w) => String(w || ''))].join('\n');

  if (effectiveProjectType(session) === 'nextjs' && HYDRATION_MISMATCH_RE.test(haystack)) {
    const r = await repairPreviewPathnameHydration(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (effectiveProjectType(session) === 'nextjs' && TEXT_HYDRATION_MISMATCH_RE.test(haystack)) {
    const r = await repairNextTextHydration(projectDir);
    if (r) return { applied: true, ...r };
  }

  // The canonical Tailwind config is scaffold-owned: restoring it is only a
  // platform invariant on the scaffolds that ship it. Anywhere else the
  // rewrite would inject @tailwindcss/postcss into a project that never
  // depended on it.
  if (POSTCSS_PLUGINS_ERR_RE.test(haystack) && scaffoldShipsDependency(session.scaffoldId, '@tailwindcss/postcss')) {
    const r = await repairPostcssConfig(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (PRERENDER_EXPORT_CRASH_RE.test(haystack) && !ACTIONABLE_PRERENDER_RE.test(haystack)) {
    const r = await repairPrerenderCrash(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (KAPLAY_UNSUPPORTED_CIRCLE_AREA_RE.test(haystack)) {
    const r = await repairKaplayCircleAreas(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/k\.rgba is not a function/i.test(haystack)) {
    const r = await repairKaplayRgba(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/Duplicate component property:\s*["']radius["']/i.test(haystack)) {
    const r = await repairDuplicateKaplayComponentRadius(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/invalid-kaplay-config-scale/i.test(haystack)) {
    const r = await repairInvalidKaplayFitScale(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/invalid-kaplay-solid-component|TypeError:\s*k\.solid is not a function/i.test(haystack)) {
    const r = await repairUnsupportedKaplaySolidComponents(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/invalid-kaplay-draw-rect-size|drawRect\(\) requires property ["']width["'] and ["']height["']/i.test(haystack)) {
    const r = await repairUnsupportedKaplayDrawRectSizeOptions(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/drawCurve[\s\S]*TypeError:\s*\w+ is not a function/i.test(haystack)) {
    const r = await repairKaplayCurveObjects(projectDir);
    if (r) return { applied: true, ...r };
  }
  if (/TypeError:\s*[A-Za-z_$][\w$]*\.onClick is not a function/i.test(haystack)) {
    const r = await repairKaplayMissingOnClickArea(projectDir, haystack);
    if (r) return { applied: true, ...r };
  }
  if (/app\/(?:global-)?error\.(?:tsx|jsx|ts|js)\s+must be a Client Component/i.test(haystack)) {
    const r = await repairNextErrorBoundaryClientDirective(projectDir, haystack);
    if (r) return { applied: true, ...r };
  }
  return { applied: false };
}

/**
 * Containment wrapper for the deterministic dispatch (audit P0.5). Most
 * repair helpers guard their reads but write with bare fs.writeFile; an
 * EACCES/ENOSPC/EROFS used to escape validateAndRepair as a rejected promise
 * — the caller saw a crashed build instead of a failed QA verdict, and no
 * rollback ran. A crashed repair is simply a repair that did not apply.
 */
export async function tryDeterministicBuildRepairSafely(options) {
  try {
    return await tryDeterministicBuildRepair(options);
  } catch (err) {
    log.warn('Deterministic repair crashed; treating as not applied', {
      sessionId: options?.session?.sessionId,
      error: err?.message || String(err),
    });
    return { applied: false, error: err?.message || String(err) };
  }
}
