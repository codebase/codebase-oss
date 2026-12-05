// @ts-check
/**
 * missing-named-export — every relative import resolves to a project file,
 * and every static `import { name } from './local'` (and
 * `export { name } from './local'`) names a binding the target module
 * actually exports. The engine19 smoke shipped a vanilla app whose route
 * modules imported `./habits.js` from the wrong directory: four 404s and a
 * dead route on every visit, which the React-only path rule never saw. Models rename or forget an export in one file and keep
 * the import in another; the browser then throws
 * "The requested module '../x.js' does not provide an export named 'y'" at
 * load time, so the whole route or page dies. A production smoke on
 * 2026-10-03 shipped a habit tracker whose stats route failed that way on
 * every visit, through a repair pass that never saw the console.
 *
 * Regex based on purpose: it runs on a pristine scaffold with no
 * node_modules. Only relative specifiers are checked; a target that
 * re-exports with `export *` is treated as opaque (no report), type-only
 * imports are skipped, and `.js` specifiers resolve to `.ts`/`.tsx` sources.
 *
 * Options:
 *   exclude    project-relative path prefixes not to scan (vendored code).
 */
import path from 'node:path';
import { IMPORT_RE, stripComments } from '../lib.mjs';

const SOURCE_RE = /\.(?:[cm]?[jt]sx?)$/;
const RESOLVE_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
/** Anything a bundler or the browser can import relatively; used only for the existence check. */
const ANY_IMPORT_EXTENSIONS = [...RESOLVE_EXTENSIONS, '.json', '.css', '.scss', '.sass', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.mp3', '.wav', '.ogg', '.glb', '.gltf', '.wasm', '.txt', '.md'];
/** `import { a, b as c } from './x'` and `export { a } from './x'` (type-only skipped). */
const NAMED_FROM_RE = /\b(import|export)\s+(type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g;
const EXPORT_DECL_RE = /\bexport\s+(?:async\s+)?(?:const|let|var|function\s*\*?|class|enum|type|interface|abstract\s+class|declare\s+\w+)\s+([\w$]+)/g;
const EXPORT_LIST_RE = /\bexport\s+(?:type\s+)?\{([^}]*)\}(?!\s*from)/g;
const EXPORT_LIST_FROM_RE = /\bexport\s+(?:type\s+)?\{([^}]*)\}\s*from\s*['"][^'"]+['"]/g;
const EXPORT_STAR_RE = /\bexport\s+\*\s*(?:as\s+[\w$]+\s*)?from\b/;
const EXPORT_DEFAULT_RE = /\bexport\s+default\b/;

/** @param {string} list @param {'local'|'exported'} side */
function namesIn(list, side) {
  return list.split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .filter((part) => !/^type\s/.test(part))
    .map((part) => {
      const [left, right] = part.split(/\s+as\s+/).map((s) => s.trim());
      return side === 'local' ? left : (right || left);
    })
    .filter(Boolean);
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {string} importer
 * @param {string} specifier
 * @returns {string|null} project-relative path of the module, or null when not local / not found
 */
function resolveLocal(ctx, importer, specifier) {
  const clean = specifier.split(/[?#]/, 1)[0];
  if (!clean.startsWith('./') && !clean.startsWith('../')) return null;
  const base = path.posix.join(path.posix.dirname(importer), clean);
  const candidates = [];
  for (const ext of RESOLVE_EXTENSIONS) candidates.push(`${base}${ext}`);
  // `./x.js` written for the browser while the source is x.ts / x.tsx.
  if (/\.js$/.test(base)) candidates.push(base.replace(/\.js$/, '.ts'), base.replace(/\.js$/, '.tsx'));
  for (const ext of RESOLVE_EXTENSIONS.slice(1)) candidates.push(path.posix.join(base, `index${ext}`));
  return candidates.find((candidate) => SOURCE_RE.test(candidate) && ctx.exists(candidate)) || null;
}

/**
 * @param {(file: string) => boolean} exists
 * @param {string} importer
 * @param {string} specifier
 * @returns {boolean} true when a relative specifier resolves to some project file (any type)
 */
function localImportExists(exists, importer, specifier) {
  const clean = specifier.split(/[?#]/, 1)[0];
  if (!clean.startsWith('./') && !clean.startsWith('../')) return true;
  const base = path.posix.join(path.posix.dirname(importer), clean);
  if (ANY_IMPORT_EXTENSIONS.some((ext) => exists(`${base}${ext}`))) return true;
  if (/\.js$/.test(base) && (exists(base.replace(/\.js$/, '.ts')) || exists(base.replace(/\.js$/, '.tsx')))) return true;
  return RESOLVE_EXTENSIONS.slice(1).some((ext) => exists(path.posix.join(base, `index${ext}`)));
}

/** @param {string} source @returns {{ names: Set<string>, opaque: boolean }} */
export function exportedNames(source) {
  const code = stripComments(source);
  const names = new Set();
  for (const match of code.matchAll(EXPORT_DECL_RE)) names.add(match[1]);
  for (const match of code.matchAll(EXPORT_LIST_RE)) for (const name of namesIn(match[1], 'exported')) names.add(name);
  for (const match of code.matchAll(EXPORT_LIST_FROM_RE)) for (const name of namesIn(match[1], 'exported')) names.add(name);
  if (EXPORT_DEFAULT_RE.test(code)) names.add('default');
  return { names, opaque: EXPORT_STAR_RE.test(code) };
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ exclude?: string[] }} options
 */
export default function missingNamedExport(ctx, options = {}) {
  const exclude = ['vendor/', 'public/vendor/', ...(options.exclude || [])];
  const files = ctx.walk('.').filter((file) => SOURCE_RE.test(file)
    && !/\.min\./.test(file)
    && !/\.d\.ts$/.test(file)
    && !exclude.some((prefix) => file.startsWith(prefix)));

  /** @type {Map<string, { names: Set<string>, opaque: boolean }>} */
  const exportCache = new Map();
  const exportsOf = (file) => {
    if (!exportCache.has(file)) exportCache.set(file, exportedNames(ctx.read(file)));
    return /** @type {{ names: Set<string>, opaque: boolean }} */ (exportCache.get(file));
  };

  // react-local-imports resolves paths with the TypeScript parser on the React
  // scaffolds, but only once node_modules exists; until then this rule covers it.
  const ruleIds = (ctx.manifest?.check?.rules || []).map((rule) => rule?.id);
  const checkExistence = !ruleIds.includes('react-local-imports') || !ctx.exists('node_modules/typescript/package.json');
  // Kit files (manifest.kit.files[].to) are materialised into the project at
  // clone time; a check run on the bare scaffold tree must not miss them.
  const kitTargets = new Set((ctx.manifest?.kit?.files || []).map((entry) => String(entry?.to || '').replace(/\\/g, '/')));
  const existsOrKit = (file) => ctx.exists(file) || kitTargets.has(file);

  for (const file of files) {
    const code = stripComments(ctx.read(file));
    if (checkExistence) {
      const seen = new Set();
      for (const match of code.matchAll(IMPORT_RE)) {
        const specifier = match[1];
        if (seen.has(specifier) || localImportExists(existsOrKit, file, specifier)) continue;
        seen.add(specifier);
        // Same code and message as react-local-imports: the engine's repair guidance matches them.
        ctx.error(
          'missing-local-import',
          `Local import "${specifier}" does not resolve to a project file. Create the imported module or remove the stale import.`,
          file,
          'Fix every missing local import reported in this single check before validation reruns.',
        );
      }
    }
    for (const match of code.matchAll(NAMED_FROM_RE)) {
      if (match[2]) continue; // import type / export type
      const target = resolveLocal(ctx, file, match[4]);
      if (!target || target === file) continue;
      const { names, opaque } = exportsOf(target);
      if (opaque) continue;
      const missing = namesIn(match[3], 'local').filter((name) => !names.has(name));
      if (missing.length === 0) continue;
      const line = code.slice(0, match.index || 0).split('\n').length;
      const list = missing.map((name) => `'${name}'`).join(', ');
      ctx.error(
        'missing-named-export',
        `${file}:${line} imports ${list} from '${match[4]}', but ${target} does not export ${missing.length === 1 ? 'it' : 'them'}; the module fails to load in the browser.`,
        file,
        `Export ${list} from ${target}, or import a name it does export (${[...names].slice(0, 8).join(', ') || 'nothing is exported yet'}).`,
      );
    }
  }
}
