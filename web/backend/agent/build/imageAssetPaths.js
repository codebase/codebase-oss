/**
 * Where a scaffold serves local images from, and how source code must spell
 * a URL to one so it resolves in the preview (served below
 * /preview/<projectId>/) as well as in exports and deploys.
 *
 * - Next scaffolds: `public/` is served at the app root under the preview
 *   basePath. A plain `<img src="/x">` is not basePath-prefixed, but every
 *   escaped root request is redirected back under /preview/<id>/, and a
 *   relative URL would break on nested app routes. Keep root-absolute.
 * - Vite scaffolds (`base: './'`): runtime strings in components resolve
 *   against the document, and previews force HashRouter, so a relative
 *   `images/x.webp` resolves directly. index.html and CSS go through Vite,
 *   which rewrites root-absolute public URLs against `base` itself.
 * - Static (vanilla) scaffolds: no bundler. HTML and CSS URLs resolve
 *   against their own file; strings in scripts resolve against the page.
 */
import path from 'path';
import { familyOf, projectTypeOf } from '../../services/scaffoldRegistry.js';

const STYLE_BY_PROJECT_TYPE = Object.freeze({
  nextjs: 'next',
  'built-frontend': 'vite',
  static: 'static',
});

/**
 * Game scaffolds ship zero binary assets by contract, so they have no
 * serving style; every app follows its project type.
 * @returns {'next'|'vite'|'static'|null}
 */
export function imageServingStyleFor(scaffoldId) {
  if (familyOf(scaffoldId) === 'game') return null;
  return STYLE_BY_PROJECT_TYPE[projectTypeOf(scaffoldId)] ?? null;
}

const posix = path.posix;

function normalizeRel(p) {
  return posix.normalize(String(p || '').replace(/\\/g, '/').replace(/^\.?\/+/, ''));
}

/** Path at which the browser sees a disk file, relative to the app root. */
export function servedPathFor(diskPath) {
  const clean = normalizeRel(diskPath);
  return clean.startsWith('public/') ? clean.slice('public/'.length) : clean;
}

/**
 * Where a local image URL written in `fromFile` lives on disk, or null when
 * the value is not a local path (remote, data:, dynamic, escapes the root).
 */
export function diskPathForImageUrl(scaffoldId, url, fromFile) {
  const value = String(url || '').split(/[?#]/)[0].trim();
  if (!value || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(value) || /[{}$<>]/.test(value)) return null;
  const style = imageServingStyleFor(scaffoldId);
  const ext = posix.extname(String(fromFile || '')).toLowerCase();
  const bundled = style === 'next' || style === 'vite';
  // Relative CSS URLs (and static-site HTML) resolve against their own file;
  // under a bundler that makes them module imports, not public files.
  const fileRelative = !value.startsWith('/')
    && (ext === '.css' || (style === 'static' && ext === '.html'));
  const joined = fileRelative ? posix.join(posix.dirname(normalizeRel(fromFile)), value) : value;
  const clean = normalizeRel(joined);
  if (!clean || clean === '.' || clean.startsWith('..')) return null;
  if (!bundled || (fileRelative && ext === '.css')) return clean;
  return clean.startsWith('public/') ? clean : `public/${clean}`;
}

/**
 * The URL `fromFile` should use for the image stored at `diskPath`, or null
 * when the scaffold has no known rule (leave such references alone).
 */
export function imageSrcFor(scaffoldId, diskPath, fromFile) {
  const style = imageServingStyleFor(scaffoldId);
  if (!style) return null;
  const served = servedPathFor(diskPath);
  const ext = posix.extname(String(fromFile || '')).toLowerCase();
  const inPublic = normalizeRel(diskPath).startsWith('public/');
  if (style !== 'static' && ext === '.css' && !inPublic) {
    // A bundled stylesheet imports a non-public image relative to itself.
    const rel = posix.relative(posix.dirname(normalizeRel(fromFile)), normalizeRel(diskPath));
    return rel.startsWith('.') ? rel : `./${rel}`;
  }
  if (style === 'next') return `/${served}`;
  if (style === 'vite') return ext === '.css' || ext === '.html' ? `/${served}` : served;
  if (ext === '.css' || ext === '.html') {
    return posix.relative(posix.dirname(normalizeRel(fromFile)), normalizeRel(diskPath)) || served;
  }
  return served;
}
