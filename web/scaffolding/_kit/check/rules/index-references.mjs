// @ts-check
/**
 * index-references — the source index.html loads the scaffold's entry module
 * and never points at build output. Silent when index.html is absent
 * (manifest-integrity reports the missing entry file).
 *
 * Options: entry — the substring index.html must contain (e.g. 'src/main.js').
 */

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ entry?: string }} options
 */
export default function indexReferences(ctx, options = {}) {
  const html = ctx.read('index.html');
  if (!html) return;
  if (/dist\//i.test(html)) {
    ctx.error('source-index-references-dist', 'Source index.html must not reference dist/ assets.', 'index.html');
  }
  if (options.entry && !html.includes(options.entry)) {
    ctx.error('missing-source-entry-reference', `index.html should load ${options.entry}.`, 'index.html');
  }
}
