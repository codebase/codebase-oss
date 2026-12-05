// @ts-check
/**
 * svg-path-syntax — every literal `<path d="…">` parses as SVG path data.
 * Models reproduce icon paths from memory and drop or double a number; the
 * browser then stops drawing at that point and logs
 * "Error: <path> attribute d: Expected number", which no build step sees and
 * which a QA pass only notices if it reads the preview console. A production
 * smoke caught `a2 2 2 0 0 0 2 2` (eight numbers for a seven-argument arc).
 *
 * Only string literals are checked: `d={expr}` and template interpolation
 * are skipped. Arc flags are parsed as single characters, so the compact
 * form `a1 1 0 01 5 5` that icon sets ship is accepted.
 *
 * Options:
 *   exclude    project-relative path prefixes not to scan (vendored code).
 */

const SOURCE_RE = /\.(?:html?|svg|[cm]?[jt]sx?|svelte|vue|astro)$/i;
const PATH_TAG_RE = /<path\b([^>]*?)\/?>/gi;
const D_ATTR_RE = /(?:^|\s)d\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*"([^"]*)"\s*\}|\{\s*'([^']*)'\s*\}|\{\s*`([^`$]*)`\s*\})/;

/** Argument count per command letter; flags inside `a` are handled separately. */
const ARITY = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
const NUMBER_RE = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/;

/**
 * @param {string} d
 * @returns {string | null} a reason when the path data is malformed, else null
 */
export function pathDataError(d) {
  let i = 0;
  const n = d.length;
  const skipSeparators = () => { while (i < n && /[\s,]/.test(d[i])) i += 1; };
  const readNumber = () => {
    const match = NUMBER_RE.exec(d.slice(i));
    if (!match) return null;
    i += match[0].length;
    return match[0];
  };
  const readFlag = () => {
    if (d[i] === '0' || d[i] === '1') { i += 1; return true; }
    return false;
  };

  skipSeparators();
  if (i >= n) return null; // empty d is legal (draws nothing)
  let command = '';
  let seenCommand = false;
  while (i < n) {
    skipSeparators();
    if (i >= n) break;
    const ch = d[i];
    if (/[a-zA-Z]/.test(ch)) {
      if (!(ch.toLowerCase() in ARITY)) return `unknown command "${ch}"`;
      if (!seenCommand && ch.toLowerCase() !== 'm') return `path data must start with M, not "${ch}"`;
      command = ch;
      seenCommand = true;
      i += 1;
      skipSeparators();
      if (command.toLowerCase() === 'z') continue;
      if (i >= n || /[a-zA-Z]/.test(d[i])) return `"${command}" has no arguments`;
    } else if (!seenCommand) {
      return 'path data must start with M';
    } else if (command.toLowerCase() === 'z') {
      return `number after "${command}" without a command`;
    }
    const lower = command.toLowerCase();
    // One segment of arguments; the loop repeats while more numbers follow.
    if (lower === 'a') {
      for (let k = 0; k < 3; k += 1) {
        skipSeparators();
        if (readNumber() === null) return `"${command}" expected a number at offset ${i}`;
      }
      for (let k = 0; k < 2; k += 1) {
        skipSeparators();
        if (!readFlag()) return `"${command}" flag at offset ${i} must be 0 or 1`;
      }
      for (let k = 0; k < 2; k += 1) {
        skipSeparators();
        if (readNumber() === null) return `"${command}" expected a number at offset ${i}`;
      }
    } else {
      for (let k = 0; k < ARITY[lower]; k += 1) {
        skipSeparators();
        if (readNumber() === null) return `"${command}" expected ${ARITY[lower]} numbers per segment, ran out at offset ${i}`;
      }
    }
    // After M, implicit repeats are L.
    if (lower === 'm') command = command === 'M' ? 'L' : 'l';
    skipSeparators();
    if (i < n && !/[a-zA-Z]/.test(d[i]) && !NUMBER_RE.test(d.slice(i))) {
      return `unexpected character "${d[i]}" at offset ${i}`;
    }
  }
  return null;
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ exclude?: string[] }} options
 */
export default function svgPathSyntax(ctx, options = {}) {
  const exclude = ['vendor/', 'public/vendor/', ...(options.exclude || [])];
  const files = ctx.walk('.').filter((file) => SOURCE_RE.test(file)
    && !/\.min\./.test(file)
    && !exclude.some((prefix) => file.startsWith(prefix)));

  for (const file of files) {
    const source = ctx.read(file);
    if (!/<path\b/i.test(source)) continue;
    let reported = 0;
    for (const tag of source.matchAll(PATH_TAG_RE)) {
      const attr = D_ATTR_RE.exec(tag[1]);
      if (!attr) continue;
      const d = attr[1] ?? attr[2] ?? attr[3] ?? attr[4] ?? attr[5];
      if (d === undefined || d.includes('${')) continue; // interpolated inside a template literal
      const reason = pathDataError(d.replace(/\s+/g, ' ').trim());
      if (!reason) continue;
      const line = source.slice(0, tag.index || 0).split('\n').length;
      ctx.error(
        'svg-path-syntax',
        `<path d="${d.trim().slice(0, 48)}${d.trim().length > 48 ? '…' : ''}"> (${file}:${line}) is not valid path data: ${reason}. The browser stops drawing the icon there and logs a console error.`,
        file,
        'Copy the icon path again from its source instead of retyping it. An arc (a/A) takes exactly rx ry rotation large-arc-flag sweep-flag x y; the flags are 0 or 1.',
      );
      reported += 1;
      if (reported >= 5) break;
    }
  }
}
