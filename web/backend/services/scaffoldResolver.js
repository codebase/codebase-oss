/**
 * Scaffold selection.
 *
 * The classifier itself is an LLM call (scaffoldRouter.js) reading the catalog
 * in scaffoldCatalog.js. This module is the thin compatibility surface the rest
 * of the backend imports: pin validation, scaffold-set membership, and the
 * async entry points callers already use.
 *
 * HISTORY — why the regex is gone: selection used to be ~40 lines of keyword
 * alternations (GAME_GENRE_RE, PAGEY_RE, per-genre tests). It could only match
 * phrasings someone had anticipated, and it failed in both directions: a plan
 * that happened to contain the words "vanilla JS" beat an explicit 3D game
 * genre, while "roll a ball around and knock stuff over" matched nothing and
 * built a page template. Intent is a judgement, not a token match.
 */

import { routeScaffold, routeGameScaffold, DEFAULT_SCAFFOLD } from './scaffoldRouter.js';
import { catalogIds, isRoutableScaffold } from './scaffoldCatalog.js';
import { byFamily, familyOf } from './scaffoldRegistry.js';

export { DEFAULT_SCAFFOLD };
// Routing id → { dir, preset }. The table lives in the import-free
// scaffoldPresets.js so the manifest registry and the zero-dependency scripts
// can read it without pulling the router (and its LLM client) in.
export { SCAFFOLD_PRESETS, resolveScaffoldSource } from './scaffoldPresets.js';

/**
 * Choose a scaffold from the user's prompt plus any Q&A answers.
 *
 * ASYNC as of the LLM router. Callers that previously destructured the result
 * synchronously must await it.
 *
 * @param {string} originalPrompt
 * @param {Array<{questionText?: string, answer?: string}>} [qaHistory]
 * @returns {Promise<{ scaffoldId: string, reason: string, source: string, confidence: number }>}
 */
export async function resolveScaffoldFromQA(originalPrompt, qaHistory = []) {
  return routeScaffold(originalPrompt, { qaHistory });
}

/**
 * Pre-resolve the scaffold for a GAME prompt, before the Q&A runs, so the
 * question generator knows the stack is already fixed and asks about gameplay
 * instead of frameworks. Returns null for non-game prompts, whose framework
 * question is legitimate.
 *
 * @param {string} prompt
 * @returns {Promise<string|null>}
 */
export async function resolveGameScaffoldFromPrompt(prompt) {
  return routeGameScaffold(prompt);
}

// The curated Base scaffold: the one manifest whose routing.family is
// 'base'. It is pin-only, so the router never selects it from a freeform
// prompt — the Base builder launches the workspace with it chosen and a
// recipe from services/baseRecipes.js. Mirrors BASE_SCAFFOLD in
// web/lib/baseApps.ts (the frontend catalog).
export const BASE_SCAFFOLD = byFamily('base')[0]?.id ?? null;

/**
 * The ONE answer to "is this a Base App?" in the backend. Every Base special
 * case (Next.js project type, guarded wallet plumbing, publish checks, the
 * shared orientation) keys on the manifest's family instead of on an id.
 */
export function isBaseScaffold(id) {
  return familyOf(id) === 'base';
}

/**
 * True for any playable-game scaffold (2D or 3D). Game builds behave
 * differently from app builds — they iterate heavily on a single game file — so
 * callers that tune limits or prompts for games key off this.
 */
export function isGameScaffold(id) {
  return familyOf(id) === 'game';
}

/** True for a scaffold the router may select. */
export function isSupportedScaffold(id) {
  return isRoutableScaffold(id);
}

/**
 * Scaffolds that may be explicitly PINNED on a session (set-scaffold) — the
 * routable catalog plus the curated Base scaffolds. Broader than
 * isSupportedScaffold (which gates auto-selection) on purpose.
 */
export function isPinnableScaffold(id) {
  return isSupportedScaffold(id) || isBaseScaffold(id);
}

/** Every scaffold id the router may return. */
export function supportedScaffoldIds() {
  return catalogIds();
}
