// @ts-check
/**
 * package-scripts — a bundled scaffold keeps the npm scripts the platform
 * runs (`dev`, `build`, `codebase:check`).
 *
 * Options: required — script names that must exist.
 */

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ required?: string[] }} options
 */
export default function packageScripts(ctx, options = {}) {
  const pkg = ctx.readJson('package.json');
  if (!pkg) return; // manifest-integrity already reported it
  for (const name of options.required || ['dev', 'build', 'codebase:check']) {
    if (!pkg.scripts?.[name]) {
      ctx.error('missing-package-script', `package.json is missing the "${name}" script.`, 'package.json');
    }
  }
}
