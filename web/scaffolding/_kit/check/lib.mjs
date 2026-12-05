// @ts-check
/**
 * Shared helpers for codebase:check rule modules. Dependency-free Node ESM;
 * everything a rule needs to read the project arrives on the context object
 * that `createContext()` builds, so a rule never touches `process` or the
 * filesystem root directly.
 */
import fs from 'node:fs';
import path from 'node:path';

/** Directories no rule ever walks: VCS, installs, build output, the harness. */
export const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.next', 'coverage', '.turbo', '.codebase']);

/** Static or dynamic `import` specifier, first capture group. */
export const IMPORT_RE = /(?:import\s+(?:[^'"]+?\s+from\s+)?|import\s*\()\s*['"]([^'"]+)['"]/g;

/** Asset extensions a procedural (no binary assets) scaffold must not carry. */
export const BINARY_ASSET_RE = /\.(png|jpe?g|gif|webp|bmp|mp3|wav|ogg|m4a|glb|gltf|fbx|obj|mtl)$/i;

/** @param {string} file */
export function hasGlob(file) {
  return /[*?[\]{}]/.test(file);
}

/** Drop block and line comments so prose about a rule cannot trip the rule. */
export function stripComments(source) {
  return String(source)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** @param {string} value */
export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * @typedef {{ code: string, message: string, file?: string, hint?: string, strictError?: boolean }} Finding
 * @typedef {object} CheckContext
 * @property {string} root            absolute project root
 * @property {object} manifest        parsed .codebase/scaffold-manifest.json ({} when absent)
 * @property {string} scaffoldId
 * @property {(file: string) => string} abs
 * @property {(file: string) => string} rel
 * @property {(file: string) => boolean} exists
 * @property {(file: string) => string} read           '' when unreadable
 * @property {(file: string) => any} readJson          null when unreadable or invalid
 * @property {(dir?: string) => string[]} walk         project-relative, forward slashes, SKIP_DIRS pruned
 * @property {(code: string, message: string, file?: string, hint?: string) => void} error
 * @property {(code: string, message: string, file?: string, hint?: string, extra?: { strictError?: boolean }) => void} warn
 * @property {(code: string, message: string, file?: string) => void} hint
 * @property {{ errors: Finding[], warnings: Finding[], hints: Finding[] }} findings
 */

/**
 * @param {string} root absolute project root
 * @returns {CheckContext}
 */
export function createContext(root) {
  /** @type {Finding[]} */
  const errors = [];
  /** @type {Finding[]} */
  const warnings = [];
  /** @type {Finding[]} */
  const hints = [];

  const rel = (file) => file.split(path.sep).join('/');
  const abs = (file) => path.join(root, file);
  const exists = (file) => fs.existsSync(abs(file));
  const read = (file) => {
    try {
      return fs.readFileSync(abs(file), 'utf8');
    } catch {
      return '';
    }
  };
  const readJson = (file) => {
    try {
      return JSON.parse(read(file));
    } catch {
      return null;
    }
  };
  const walk = (dir = '.') => {
    /** @type {string[]} */
    const out = [];
    const start = abs(dir);
    if (!fs.existsSync(start)) return out;
    for (const entry of fs.readdirSync(start, { withFileTypes: true })) {
      if (SKIP_DIRS.has(entry.name)) continue;
      const child = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walk(child));
      else out.push(rel(child));
    }
    return out;
  };

  /**
   * @param {Finding[]} list
   * @param {string} code @param {string} message @param {string} [file] @param {string} [hint]
   * @param {{ strictError?: boolean }} [extra]
   */
  const add = (list, code, message, file, hint, extra = {}) => {
    list.push({
      code,
      message,
      ...(file ? { file } : {}),
      ...(hint ? { hint } : {}),
      ...(extra.strictError ? { strictError: true } : {}),
    });
  };

  return {
    root,
    manifest: {},
    scaffoldId: path.basename(root),
    abs,
    rel,
    exists,
    read,
    readJson,
    walk,
    error: (code, message, file, hint) => add(errors, code, message, file, hint),
    warn: (code, message, file, hint, extra) => add(warnings, code, message, file, hint, extra),
    hint: (code, message, file) => add(hints, code, message, file),
    findings: { errors, warnings, hints },
  };
}
