// @ts-check
/**
 * unregistered-hash-route — every `#/path` link, `router.go('/path')` and
 * `location.hash = '#/path'` in the vanilla SPA names a route the router can
 * resolve: a `path:` entry of `appConfig.pages` (or a key of the route table)
 * matched the way src/router.js matches — exactly, by `:param` segments, or by
 * falling back to a registered parent. A link to nothing renders the router's
 * "Not found" box, which is a user-visible failure no build step sees.
 *
 * Options:
 *   config   the module that declares the routes (default 'src/main.js').
 *            When it declares none the rule stays silent — a project that
 *            moved its routing elsewhere is not judged.
 */
import { stripComments } from '../lib.mjs';

const ROUTE_DECL_RE = /\bpath\s*:\s*['"](\/[^'"]*)['"]/g;
const ROUTE_KEY_RE = /['"](\/[^'"\s]*)['"]\s*:\s*(?:\(\)|async|function|import|\w+\s*[,}])/g;
const LINK_RES = [
  /\bhref\s*=\s*["']#(\/[^"'?]*)["']/g,
  /\bhref\s*:\s*["']#(\/[^"'?]*)["']/g,
  /\bhref\s*[=:]\s*`#(\/[^`?]*)`/g,
  /\.go\(\s*["'](\/[^"'?]*)["']\s*\)/g,
  /\blocation\.hash\s*=\s*["']#(\/[^"'?]*)["']/g,
];

/** @param {string} pattern @param {string} path */
function segmentsMatch(pattern, path) {
  const a = pattern.split('/');
  const b = path.split('/');
  if (a.length !== b.length) return false;
  return a.every((part, i) => (part.startsWith(':') ? b[i].length > 0 : part === b[i]));
}

/** Mirrors resolveRouteMatch in src/router.js. @param {string[]} routes @param {string} path */
export function routeIsRegistered(routes, path) {
  if (routes.includes(path)) return true;
  if (path.includes(':')) {
    // A templated link (`#/items/${id}`) is a dynamic path; it is fine when a
    // dynamic route has the same shape.
    return routes.some((pattern) => pattern.includes(':') && segmentsMatch(pattern, path));
  }
  if (routes.some((pattern) => pattern.includes(':') && segmentsMatch(pattern, path))) return true;
  let candidate = path;
  while (candidate.lastIndexOf('/') > 0) {
    candidate = candidate.slice(0, candidate.lastIndexOf('/'));
    if (routes.includes(candidate)) return true;
  }
  return false;
}

/** @param {string} raw a hash link target, possibly templated */
function normalizeLink(raw) {
  return (raw.replace(/\$\{[^}]*\}/g, ':param').replace(/\/+$/, '') || '/');
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ config?: string }} options
 */
export default function unregisteredHashRoute(ctx, options = {}) {
  const configFile = options.config || 'src/main.js';
  const config = stripComments(ctx.read(configFile));
  const routes = new Set();
  for (const match of config.matchAll(ROUTE_DECL_RE)) routes.add(match[1].replace(/\/+$/, '') || '/');
  for (const match of config.matchAll(ROUTE_KEY_RE)) routes.add(match[1].replace(/\/+$/, '') || '/');
  if (routes.size === 0) return;
  const registered = [...routes];

  const files = ['index.html', ...ctx.walk('src').filter((f) => f.endsWith('.js') && f !== 'src/router.js')];
  const reported = new Set();
  for (const file of files) {
    const source = stripComments(ctx.read(file));
    for (const re of LINK_RES) {
      for (const match of source.matchAll(re)) {
        const target = normalizeLink(match[1]);
        if (routeIsRegistered(registered, target)) continue;
        const key = `${file}:${target}`;
        if (reported.has(key)) continue;
        reported.add(key);
        ctx.error(
          'unregistered-hash-route',
          `Link to #${target} has no route: appConfig.pages in ${configFile} declares ${registered.map((r) => `"${r}"`).join(', ')}.`,
          file,
          `Add { path: '${target}', … } to appConfig.pages (with nav: false for a detail route) or point the link at an existing route.`,
        );
      }
    }
  }
}
