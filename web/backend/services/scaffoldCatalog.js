/**
 * Scaffold catalog — what each routable scaffold is FOR, as the routing
 * model reads it.
 *
 * Scaffold selection is an LLM decision (see scaffoldRouter.js). A model can
 * only choose well if the options describe themselves honestly, so each
 * entry carries:
 *
 *   - `use`    what this skeleton is the right answer for
 *   - `avoid`  what it is the WRONG answer for (the part that actually
 *              prevents misroutes — "3D arena" and "3D physics" are
 *              indistinguishable without it)
 *   - `tier`   'instant' (vendored engine, no install) or 'bundled'
 *              (npm install + vite build; buys physics/postprocessing/Phaser)
 *
 * The entries are a VIEW over the manifests' `routing` fields
 * (services/scaffoldRegistry.js). Adding a scaffold means writing its
 * manifest; nothing here is hand-maintained.
 */
import { routableScaffolds } from './scaffoldRegistry.js';

/**
 * @typedef {Object} CatalogEntry
 * @property {string} id
 * @property {string} label
 * @property {'app'|'game'} kind
 * @property {'instant'|'bundled'} tier
 * @property {string} use
 * @property {string} avoid
 */

/** @type {CatalogEntry[]} in catalog order (routing.order) */
export const SCAFFOLD_CATALOG = Object.freeze(routableScaffolds().map(({ id, manifest: { routing } }) => Object.freeze({
  id,
  label: routing.label,
  kind: routing.kind,
  tier: routing.tier,
  use: routing.use,
  avoid: routing.avoid,
})));

const BY_ID = new Map(SCAFFOLD_CATALOG.map((e) => [e.id, e]));

/** @param {string} id */
export function catalogEntry(id) {
  return BY_ID.get(id) || null;
}

/** @param {string} id */
export function isRoutableScaffold(id) {
  return typeof id === 'string' && BY_ID.has(id);
}

export function catalogIds() {
  return SCAFFOLD_CATALOG.map((e) => e.id);
}

/**
 * Render the catalog as the option list handed to the routing model. Kept here
 * (not in the router) so the prompt cannot drift from the data.
 * @returns {string}
 */
export function catalogPromptBlock() {
  return SCAFFOLD_CATALOG
    .map((e) => [
      `- id: ${e.id}`,
      `  name: ${e.label} [${e.kind}, ${e.tier === 'bundled' ? 'needs npm install' : 'instant preview'}]`,
      `  use when: ${e.use}`,
      `  do NOT use when: ${e.avoid}`,
    ].join('\n'))
    .join('\n');
}
