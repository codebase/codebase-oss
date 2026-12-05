// @ts-check
/**
 * next-hydration-hazard — render-time values that differ between the server
 * and the browser. A `"use client"` component is still server-rendered for its
 * first frame, so `Math.random()`, `Date.now()` or `new Date()` in render
 * output hydrates to a mismatch, and `window` / `localStorage` / `document` at
 * render time throws on the server. Inside `useEffect` / `useLayoutEffect`,
 * an event handler or behind a `typeof window` guard the same code is fine.
 *
 * A warning, not an error (strict mode leaves it a warning): the heuristic is
 * brace-matched, not type-checked, and the repair guidance for a hydration
 * failure already names these exact causes.
 *
 * Options:
 *   dirs   directories whose .tsx/.jsx files are components (default
 *          ['app', 'components', 'src']).
 */
import { stripComments } from '../lib.mjs';

const HAZARDS = [
  { re: /\bMath\.random\s*\(/g, what: 'Math.random()', kind: 'value' },
  { re: /\bDate\.now\s*\(/g, what: 'Date.now()', kind: 'value' },
  { re: /\bnew\s+Date\s*\(/g, what: 'new Date()', kind: 'value' },
  { re: /\bwindow\s*\./g, what: 'window', kind: 'global' },
  { re: /\blocalStorage\b/g, what: 'localStorage', kind: 'global' },
  { re: /\bsessionStorage\b/g, what: 'sessionStorage', kind: 'global' },
  { re: /\bdocument\s*\./g, what: 'document', kind: 'global' },
  { re: /\bnavigator\s*\./g, what: 'navigator', kind: 'global' },
];
/** Call sites whose callback body runs only in the browser, after render. */
const SAFE_CALL_RE = /\b(?:useEffect|useLayoutEffect|useInsertionEffect|useCallback|useImperativeHandle|addEventListener|setTimeout|setInterval|requestAnimationFrame|\.then|\.catch|\.finally)\s*\(/g;
/** JSX event props and handler functions: run on user input, never during render. */
const HANDLER_PROP_RE = /\bon[A-Z]\w*\s*=\s*\{/g;
const HANDLER_FN_RE = /\b(?:const|let|function)\s+(?:handle|on)[A-Z]\w*\s*(?:=\s*(?:async\s*)?(?:\([^)]*\)|\w+)\s*=>|\([^)]*\)\s*(?=\{))/g;
const GUARD_RE = /typeof\s+(?:window|document|navigator|localStorage)\s*(?:!==?|===?)/;

/** Index of the bracket closing the one at `open`, or source.length. */
function closing(source, open) {
  const pairs = { '(': ')', '{': '}', '[': ']' };
  const stack = [];
  for (let i = open; i < source.length; i += 1) {
    const ch = source[i];
    if (pairs[ch]) stack.push(pairs[ch]);
    else if (ch === ')' || ch === '}' || ch === ']') {
      if (stack.pop() !== ch) return i;
      if (stack.length === 0) return i;
    }
  }
  return source.length;
}

/** End of the statement starting at `from`: the first `;` or newline at bracket depth 0. */
function statementEnd(source, from) {
  let depth = 0;
  for (let i = from; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === '(' || ch === '{' || ch === '[') depth += 1;
    else if (ch === ')' || ch === '}' || ch === ']') depth -= 1;
    else if (depth <= 0 && (ch === ';' || ch === '\n')) return i;
  }
  return source.length;
}

/** Ranges of `source` that run outside render. @returns {Array<[number, number]>} */
function safeRanges(source) {
  const ranges = [];
  for (const match of source.matchAll(SAFE_CALL_RE)) {
    const open = (match.index || 0) + match[0].length - 1;
    ranges.push([open, closing(source, open)]);
  }
  for (const match of source.matchAll(HANDLER_PROP_RE)) {
    const open = (match.index || 0) + match[0].length - 1;
    ranges.push([open, closing(source, open)]);
  }
  for (const match of source.matchAll(HANDLER_FN_RE)) {
    // A block body is matched by its braces; an expression body runs to the
    // end of its statement.
    const from = (match.index || 0) + match[0].length;
    const rest = source.slice(from).match(/^\s*\{/);
    ranges.push(rest ? [from + rest[0].length - 1, closing(source, from + rest[0].length - 1)] : [from - 1, statementEnd(source, from)]);
  }
  return ranges;
}

/** @param {string} source @param {number} index */
function lineOf(source, index) {
  const start = source.lastIndexOf('\n', index) + 1;
  const end = source.indexOf('\n', index);
  return source.slice(start, end === -1 ? source.length : end);
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ dirs?: string[] }} options
 */
export default function nextHydrationHazard(ctx, options = {}) {
  const dirs = options.dirs || ['app', 'components', 'src'];
  const files = dirs.flatMap((dir) => ctx.walk(dir)).filter((f) => /\.[cm]?[jt]sx$/.test(f) && !/\.(?:test|spec|stories)\./.test(f));
  for (const file of files) {
    const source = stripComments(ctx.read(file));
    if (!/\breturn\s*\(?\s*</.test(source) && !/=>\s*\(?\s*</.test(source)) continue; // renders no JSX
    const safe = safeRanges(source);
    const inSafe = (index) => safe.some(([a, b]) => index > a && index < b);
    const found = new Set();
    for (const hazard of HAZARDS) {
      for (const match of source.matchAll(hazard.re)) {
        const index = match.index || 0;
        if (inSafe(index)) continue;
        if (hazard.kind === 'global' && GUARD_RE.test(lineOf(source, index))) continue;
        found.add(hazard.what);
        break;
      }
    }
    if (found.size === 0) continue;
    const list = [...found].join(', ');
    ctx.warn(
      'next-hydration-hazard',
      `${file} reads ${list} at render time; the server and the browser will render different output (or the server will throw).`,
      file,
      'Move browser-only reads into useEffect or an event handler, and replace render-time random/time values with deterministic props or state set after mount.',
    );
  }
}
