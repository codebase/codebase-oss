// @ts-check
/**
 * generated-output — build output is present AND the manifest lists that
 * directory as editable, so the model could mistake it for source. When the
 * output directory is guarded (the usual case: `dist/**` in guardedFiles) the
 * guard already blocks edits and a hint on every run is noise, so the rule
 * stays silent.
 *
 * Options: paths — output directories to look for (default ['dist', '.next']).
 */

/** @param {string} dir @param {string} pattern an editableFiles entry */
function patternCovers(dir, pattern) {
  const normalized = String(pattern).replace(/^\.\//, '');
  return normalized === dir || normalized.startsWith(`${dir}/`);
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ paths?: string[] }} options
 */
export default function generatedOutput(ctx, options = {}) {
  const editable = Array.isArray(ctx.manifest?.editableFiles) ? ctx.manifest.editableFiles : [];
  for (const file of options.paths || ['dist', '.next']) {
    if (!ctx.exists(file)) continue;
    if (!editable.some((pattern) => patternCovers(file, pattern))) continue;
    ctx.hint('generated-output-present', `${file} is generated output. Do not edit it by hand; fix source files instead.`, file);
  }
}
