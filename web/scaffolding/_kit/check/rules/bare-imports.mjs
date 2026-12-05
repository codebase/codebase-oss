// @ts-check
/**
 * bare-imports — every import specifier resolves the way this scaffold loads
 * modules. Relative and data: imports always pass; what else passes depends
 * on the mode:
 *
 *   https-allowed  buildless browser app: full https:// ESM URLs are fine,
 *                  anything else bare is `bare-import`
 *   relative-only  hand-rolled engine, no libraries: https:// is `cdn-import`,
 *                  bare is `bare-import`
 *   import-map     zero-build Three.js: https:// is `cdn-import`; a bare
 *                  specifier must be `three` or a key (or `prefix/` key) of the
 *                  import map in index.html, else `bare-import`
 *   package        bundled (Vite): https:// is `cdn-import`; a bare specifier's
 *                  package (`@scope/name` or `name`) must be declared in
 *                  package.json dependencies/devDependencies, else `undeclared-import`
 *
 * Options: mode (default https-allowed), dir (default 'src'), extensions
 * (default ['.js']), exclude (path prefixes), hint (https-allowed only).
 */
import { IMPORT_RE } from '../lib.mjs';

const RELATIVE_RE = /^(?:\.{1,2}\/|\/|data:)/;
const HTTPS_RE = /^https?:\/\//i;

/** @param {string} html */
function importMapKeys(html) {
  const match = html.match(/<script[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) return [];
  try {
    return Object.keys(JSON.parse(match[1]).imports || {});
  } catch {
    return [];
  }
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ mode?: 'https-allowed' | 'relative-only' | 'import-map' | 'package', dir?: string, extensions?: string[], exclude?: string[], hint?: string }} options
 */
export default function bareImports(ctx, options = {}) {
  const mode = options.mode || 'https-allowed';
  const dir = options.dir || 'src';
  const extensions = options.extensions || ['.js'];
  const exclude = options.exclude || [];

  const allowedBare = mode === 'import-map' ? new Set(['three', ...importMapKeys(ctx.read('index.html'))]) : null;
  let declared = null;
  if (mode === 'package') {
    const pkg = ctx.readJson('package.json') || {};
    declared = new Set([...Object.keys(pkg.dependencies || {}), ...Object.keys(pkg.devDependencies || {})]);
  }

  const files = ctx.walk(dir)
    .filter((f) => extensions.some((ext) => f.endsWith(ext)))
    .filter((f) => !exclude.some((prefix) => f.startsWith(prefix)));

  for (const file of files) {
    const source = ctx.read(file);
    for (const match of source.matchAll(IMPORT_RE)) {
      const spec = match[1];
      if (RELATIVE_RE.test(spec)) continue;
      if (HTTPS_RE.test(spec)) {
        if (mode === 'https-allowed') continue;
        const fix = mode === 'relative-only'
          ? 'This scaffold has no libraries — write it in-engine.'
          : mode === 'import-map'
            ? 'Vendor it and map it in the import map.'
            : 'Add the package to package.json instead.';
        ctx.error('cdn-import', `Remote import "${spec}" will 404 in the preview. ${fix}`, file);
        continue;
      }
      switch (mode) {
        case 'https-allowed':
          ctx.error(
            'bare-import',
            `Bare import "${spec}" will not resolve in a browser-only scaffold.`,
            file,
            options.hint || 'Use a relative import or a full ESM CDN URL.',
          );
          break;
        case 'relative-only':
          ctx.error('bare-import', `Bare import "${spec}" cannot resolve — this scaffold has no bundler and no dependencies. Use a relative path.`, file);
          break;
        case 'import-map': {
          const ok = allowedBare.has(spec) || [...allowedBare].some((key) => key.endsWith('/') && spec.startsWith(key));
          if (!ok) ctx.error('bare-import', `Bare import "${spec}" is not in the import map. Add it to index.html or use a relative path.`, file);
          break;
        }
        case 'package': {
          const base = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
          if (!declared.has(base)) {
            ctx.error(
              'undeclared-import',
              `"${spec}" is imported but "${base}" is not in package.json — the build will fail.`,
              file,
              'Add it to dependencies, or use a relative import.',
            );
          }
          break;
        }
        default:
          ctx.error('invalid-check-rule', `bare-imports: unknown mode "${mode}".`, '.codebase/scaffold-manifest.json');
          return;
      }
    }
  }
}
