// @ts-check
/**
 * flat-layout — no root-level script.js / style.css. Those recreate the
 * training-data flat layout and bypass the scaffold's source and style layers.
 *
 * Options: hint — where the code should go instead.
 */

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ hint?: string }} options
 */
export default function flatLayout(ctx, options = {}) {
  const hint = options.hint || 'Use the scaffold source entry and style locations instead.';
  for (const file of ['script.js', 'style.css']) {
    if (ctx.exists(file)) {
      ctx.error(
        'flat-layout-file',
        `${file} recreates the training-data flat layout and bypasses scaffold primitives.`,
        file,
        hint,
      );
    }
  }
}
