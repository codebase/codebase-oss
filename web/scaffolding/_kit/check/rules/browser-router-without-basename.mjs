// @ts-check
/**
 * browser-router-without-basename — a React Router `BrowserRouter` (or
 * `createBrowserRouter`) with no `basename` resolves every route against the
 * origin root, but Codebase previews are served below `/preview/<projectId>/`,
 * so every page renders blank there. The repair guidance for the resulting
 * "blank or nearly empty route" says the same thing; this catches it before
 * the build instead of after a browser QA pass.
 */
import { stripComments } from '../lib.mjs';

const HINT = 'Codebase previews run below /preview/<projectId>/. Use HashRouter (and its import) for a portable static preview, or pass an explicit basename and test it.';

/**
 * The text of the call/statement starting at `index`, up to the matching
 * closing parenthesis of its first `(`.
 * @param {string} source @param {number} index
 */
function callText(source, index) {
  const open = source.indexOf('(', index);
  if (open === -1) return '';
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')') {
      depth -= 1;
      if (depth === 0) return source.slice(index, i + 1);
    }
  }
  return source.slice(index);
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function browserRouterWithoutBasename(ctx) {
  for (const file of ctx.walk('src').filter((f) => /\.(?:[cm]?[jt]sx?)$/.test(f))) {
    const source = stripComments(ctx.read(file));
    if (!/BrowserRouter\b/.test(source)) continue;

    for (const match of source.matchAll(/<BrowserRouter\b([^>]*)>/g)) {
      if (/\bbasename\s*=/.test(match[1])) continue;
      ctx.error(
        'browser-router-without-basename',
        '<BrowserRouter> has no basename, so every route renders blank below the preview prefix.',
        file,
        HINT,
      );
      break;
    }
    for (const match of source.matchAll(/\bcreateBrowserRouter\s*\(/g)) {
      if (/\bbasename\s*:/.test(callText(source, match.index || 0))) continue;
      ctx.error(
        'browser-router-without-basename',
        'createBrowserRouter() has no basename option, so every route renders blank below the preview prefix.',
        file,
        HINT.replace('Use HashRouter (and its import)', 'Use createHashRouter'),
      );
      break;
    }
  }
}
