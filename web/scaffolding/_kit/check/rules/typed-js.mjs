// @ts-check
/**
 * typed-js — every JavaScript module starts with `// @ts-check` so JSDoc
 * types are enforced by the typecheck stage.
 *
 * Options:
 *   dir       directory to walk (default 'src')
 *   severity  'error' (default) or 'warning'
 *   exclude   project-relative path prefixes to skip (e.g. ['assets/'])
 */

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ dir?: string, severity?: 'error' | 'warning', exclude?: string[] }} options
 */
export default function typedJs(ctx, options = {}) {
  const dir = options.dir || 'src';
  const exclude = options.exclude || [];
  const warning = options.severity === 'warning';
  for (const file of ctx.walk(dir).filter((f) => f.endsWith('.js'))) {
    if (exclude.some((prefix) => file.startsWith(prefix))) continue;
    const first = ctx.read(file).trimStart().slice(0, 12);
    if (first === '// @ts-check') continue;
    if (warning) {
      ctx.warn('missing-ts-check', 'New .js modules should start with // @ts-check for JSDoc type safety.', file);
    } else {
      ctx.error('missing-ts-check', 'Every src/*.js module must start with // @ts-check.', file);
    }
  }
}
