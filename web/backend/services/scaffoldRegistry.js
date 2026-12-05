/**
 * Scaffold registry — the engine's one view of every scaffold.
 *
 * Each scaffold under web/scaffolding/<dir>/ describes itself in
 * `.codebase/scaffold-manifest.json` (schema: web/scaffolding/
 * scaffold-manifest.schema.json). This module loads every manifest once at
 * import, validates it against the schema, expands preset bases into one
 * entry per routable id, and exposes typed accessors. Everything the engine
 * used to key on a scaffold id literal — the router catalog, the orientation
 * block, the digest config, project type, model tiers, build workflow, the
 * app/game/base family — is read from here. The engine never names an id.
 *
 * Loading is synchronous and eager: a manifest that does not validate is a
 * deploy-breaking bug, so the backend refuses to boot rather than misroute
 * builds. Tests (scaffoldRegistry.test.ts) catch it first.
 */
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';
import {
  MANIFEST_REL,
  SCAFFOLDS_ROOT,
  presetManifest,
  resolveScaffoldRoots,
  scaffoldIdsOnDisk,
} from '../agent/scaffoldManifest.js';

const SCHEMA_PATH = path.join(SCAFFOLDS_ROOT, 'scaffold-manifest.schema.json');

/**
 * @typedef {object} ScaffoldEntry
 * @property {string} id            routing id (`scaffold-3d-arena`, `scaffold-next`, …)
 * @property {string} dir           directory under web/scaffolding (the base for a preset)
 * @property {string|null} preset   preset name when the id is an overlay of a base
 * @property {string} scaffoldRoot  absolute path of `dir`
 * @property {string|null} presetRoot absolute path of the overlay directory
 * @property {object} manifest      merged manifest (preset overrides applied)
 */

/**
 * Compile the schema once. Draft 2020-12, strict mode off because the
 * schema carries a top-level `$schema` and descriptive `description`s that
 * strict ajv would otherwise flag as unknown keywords in nested places.
 */
function compileSchema() {
  const schema = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  return ajv.compile(schema);
}

function formatErrors(errors) {
  return (errors || [])
    .map((e) => `${e.instancePath || '/'} ${e.message}${e.params?.allowedValues ? ` (${e.params.allowedValues.join('|')})` : ''}`)
    .join('; ');
}

/** The problems a merged, routable-or-pinnable manifest must not have. */
function entryProblems(entry) {
  const m = entry.manifest;
  const problems = [];
  const r = m.routing || {};
  if (!r.pinOnly) {
    for (const key of ['label', 'use', 'avoid', 'order']) {
      if (r[key] === undefined || r[key] === null || r[key] === '') problems.push(`routing.${key} is required for a routable scaffold`);
    }
  }
  if ((r.tier === 'bundled') !== Boolean(m.needsInstall)) {
    problems.push(`routing.tier "${r.tier}" contradicts needsInstall=${m.needsInstall}`);
  }
  if (r.family === 'base' && !r.pinOnly) problems.push('a base-family scaffold must be pinOnly');
  if (r.family === 'game' && r.kind !== 'game') problems.push('family game requires kind game');
  if (r.family !== 'game' && r.kind === 'game') problems.push('kind game requires family game');
  if (m.prompt?.orientation && orientationPath(entry) === null) {
    problems.push(`prompt.orientation "${m.prompt.orientation}" does not exist in the scaffold or its preset`);
  }
  if (m.prompt?.conventions && scaffoldFilePath(entry, m.prompt.conventions) === null) {
    problems.push(`prompt.conventions "${m.prompt.conventions}" does not exist in the scaffold or its preset`);
  }
  return problems;
}

/** Resolve a scaffold-relative file: the preset overlay wins over the base. */
function scaffoldFilePath(entry, rel) {
  for (const root of [entry.presetRoot, entry.scaffoldRoot]) {
    if (!root) continue;
    const abs = path.join(root, rel);
    if (fs.existsSync(abs)) return abs;
  }
  return null;
}

/** Resolve the orientation file: the preset overlay wins over the base. */
function orientationPath(entry) {
  const rel = entry.manifest.prompt?.orientation;
  return rel ? scaffoldFilePath(entry, rel) : null;
}

function load() {
  const validate = compileSchema();
  /** @type {Map<string, ScaffoldEntry>} */
  const entries = new Map();
  /** @type {Map<string, object>} base manifests by dir, validated once each */
  const baseManifests = new Map();
  const failures = [];

  for (const id of scaffoldIdsOnDisk()) {
    const { dir, preset, scaffoldRoot, presetRoot } = resolveScaffoldRoots(id);
    if (!baseManifests.has(dir)) {
      const raw = JSON.parse(fs.readFileSync(path.join(scaffoldRoot, MANIFEST_REL), 'utf8'));
      if (!validate(raw)) failures.push(`${dir}: ${formatErrors(validate.errors)}`);
      if (raw.scaffoldId !== dir) failures.push(`${dir}: manifest scaffoldId "${raw.scaffoldId}" does not match its directory`);
      baseManifests.set(dir, raw);
    }
    const base = baseManifests.get(dir);
    const manifest = preset ? presetManifest(base, id, preset) : base;
    const entry = { id, dir, preset, scaffoldRoot, presetRoot, manifest };
    for (const problem of entryProblems(entry)) failures.push(`${id}: ${problem}`);
    entries.set(id, entry);
  }

  const defaults = new Map();
  for (const entry of entries.values()) {
    const d = entry.manifest.routing?.default;
    if (!d) continue;
    if (defaults.has(d)) failures.push(`${entry.id}: routing.default "${d}" is already claimed by ${defaults.get(d)}`);
    defaults.set(d, entry.id);
  }
  for (const d of ['app', 'game', '3d-game']) {
    if (!defaults.has(d)) failures.push(`no scaffold declares routing.default "${d}"`);
  }
  const orders = new Map();
  for (const entry of routableOf(entries)) {
    const o = entry.manifest.routing.order;
    if (orders.has(o)) failures.push(`${entry.id}: routing.order ${o} is already used by ${orders.get(o)}`);
    orders.set(o, entry.id);
  }

  if (failures.length > 0) {
    throw new Error(`scaffold registry: invalid manifest(s):\n  ${failures.join('\n  ')}`);
  }
  return { entries, defaults };
}

function routableOf(entries) {
  return [...entries.values()]
    .filter((e) => !e.manifest.routing?.pinOnly)
    .sort((a, b) => a.manifest.routing.order - b.manifest.routing.order);
}

const { entries: ENTRIES, defaults: DEFAULTS } = load();
const ROUTABLE = Object.freeze(routableOf(ENTRIES));
const ALL = Object.freeze([...ENTRIES.values()].sort((a, b) => a.id.localeCompare(b.id)));

/** Every scaffold a project can be created from, sorted by id. */
export function allScaffolds() {
  return ALL;
}

/** @param {unknown} id @returns {ScaffoldEntry|null} */
export function getScaffold(id) {
  return typeof id === 'string' ? ENTRIES.get(id) || null : null;
}

/** @param {unknown} id */
export function isScaffoldId(id) {
  return typeof id === 'string' && ENTRIES.has(id);
}

/** Scaffolds the router may choose, in catalog order. */
export function routableScaffolds() {
  return ROUTABLE;
}

/** @param {'app'|'game'|'base'} family */
export function byFamily(family) {
  return ALL.filter((e) => e.manifest.routing.family === family);
}

/** @param {unknown} id @returns {'app'|'game'|'base'|null} */
export function familyOf(id) {
  return getScaffold(id)?.manifest.routing.family ?? null;
}

/** @param {unknown} id @returns {'static'|'built-frontend'|'nextjs'|null} */
export function projectTypeOf(id) {
  return getScaffold(id)?.manifest.projectType ?? null;
}

/** @param {unknown} id */
export function routingOf(id) {
  return getScaffold(id)?.manifest.routing ?? null;
}

/** @param {unknown} id @returns {{firstBuild?: string, repair?: string, followUp?: string}} */
export function modelTiersOf(id) {
  return getScaffold(id)?.manifest.model ?? {};
}

/** @param {unknown} id @returns {{mode: 'direct'|'planned', prebuildPlan: boolean, boundedFirstBuild?: {entry: string}}|null} */
export function workflowOf(id) {
  return getScaffold(id)?.manifest.workflow ?? null;
}

/** @param {unknown} id @returns {{browserSmoke?: string[]}} */
export function checkOf(id) {
  return getScaffold(id)?.manifest.check ?? {};
}

/** @param {unknown} id digest configuration, or null when the scaffold has none */
export function digestOf(id) {
  return getScaffold(id)?.manifest.prompt?.digest ?? null;
}

/**
 * The scaffold the emergency fallback lands on when the routing model is
 * unreachable.
 * @param {'app'|'game'|'3d-game'} kind
 * @returns {string}
 */
export function defaultScaffoldId(kind) {
  return DEFAULTS.get(kind);
}

const orientationCache = new Map();

/**
 * The scaffold's orientation block, verbatim from its ORIENTATION.md with the
 * trailing newline removed. Tokens ({{IMAGES_LINE}}, …) are left for the
 * system prompt to fill — they are engine policy, not scaffold knowledge.
 * @param {unknown} id
 * @returns {string|null}
 */
export function orientationOf(id) {
  const entry = getScaffold(id);
  if (!entry) return null;
  if (orientationCache.has(entry.id)) return orientationCache.get(entry.id);
  const abs = orientationPath(entry);
  const text = abs ? fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').replace(/\n+$/, '') : null;
  orientationCache.set(entry.id, text);
  return text;
}
