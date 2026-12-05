// @ts-check
/**
 * undefined-css-var — every `var(--x)` without a fallback names a custom
 * property the project defines somewhere: a stylesheet, a `<style>` block, an
 * inline style, a `setProperty('--x', …)` call or a `"--x":` style key. A
 * typo'd token silently renders as `initial` (vanilla once shipped a
 * `--surface-2` nobody defined), which no build step catches.
 *
 * Options:
 *   tailwind   true when Tailwind v4 is the CSS layer: its `@theme` namespaces
 *              (--color-*, --spacing-*, --font-*, …) are defined by the
 *              framework at build time and are not project tokens.
 *   ignore     extra prefixes to skip (default always skips --tw- and --radix-).
 *   exclude    project-relative path prefixes not to scan (vendored code).
 */

const SOURCE_RE = /\.(?:css|html?|[cm]?[jt]sx?|svelte|vue|astro)$/i;
const ALWAYS_IGNORED = ['--tw-', '--radix-'];
/** Tailwind v4 theme namespaces: utilities and user CSS may reference them freely. */
const TAILWIND_NAMESPACES = [
  '--color-', '--font-', '--text-', '--font-weight-', '--tracking-', '--leading-',
  '--breakpoint-', '--container-', '--spacing', '--radius-', '--shadow-', '--inset-shadow-',
  '--drop-shadow-', '--blur-', '--perspective-', '--aspect-', '--ease-', '--animate-',
  '--default-',
];
const DEFINITION_RE = /(--[a-zA-Z0-9_-]+)["']?\s*:/g;
const PROPERTY_RULE_RE = /@property\s+(--[a-zA-Z0-9_-]+)/g;
const SET_PROPERTY_RE = /setProperty\(\s*["'`](--[a-zA-Z0-9_-]+)["'`]/g;
const USAGE_RE = /var\(\s*(--[a-zA-Z0-9_-]+)\s*([,)])/g;

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ tailwind?: boolean, ignore?: string[], exclude?: string[] }} options
 */
export default function undefinedCssVar(ctx, options = {}) {
  const exclude = ['vendor/', ...(options.exclude || [])];
  const ignored = [...ALWAYS_IGNORED, ...(options.tailwind ? TAILWIND_NAMESPACES : []), ...(options.ignore || [])];
  const files = ctx.walk('.').filter((file) => SOURCE_RE.test(file)
    && !/\.min\./.test(file)
    && !exclude.some((prefix) => file.startsWith(prefix)));

  const defined = new Set();
  /** @type {Map<string, { file: string, line: number }>} first use of each property without a fallback */
  const used = new Map();
  for (const file of files) {
    const source = ctx.read(file);
    for (const re of [DEFINITION_RE, PROPERTY_RULE_RE, SET_PROPERTY_RE]) {
      for (const match of source.matchAll(re)) defined.add(match[1]);
    }
    for (const match of source.matchAll(USAGE_RE)) {
      if (match[2] === ',') continue; // has a fallback value
      const name = match[1];
      if (used.has(name)) continue;
      const line = source.slice(0, match.index || 0).split('\n').length;
      used.set(name, { file, line });
    }
  }

  for (const [name, where] of used) {
    if (defined.has(name)) continue;
    if (ignored.some((prefix) => name.startsWith(prefix))) continue;
    ctx.error(
      'undefined-css-var',
      `var(${name}) is used (${where.file}:${where.line}) but no stylesheet or script defines ${name}; it renders as nothing.`,
      where.file,
      `Define ${name} in the token stylesheet, use an existing token, or give the var() a fallback value.`,
    );
  }
}
