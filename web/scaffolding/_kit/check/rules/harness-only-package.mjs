// @ts-check
/**
 * harness-only-package — a zero-install scaffold's package.json carries the
 * codebase:check harness (plus an optional static dev server) and nothing
 * else: no build scripts, no npm dependencies.
 *
 * Options:
 *   codePrefix          code prefix: `<codePrefix>-extra-scripts`, `<codePrefix>-npm-dependencies`
 *   label               how the scaffold names itself in messages ("Vanilla")
 *   checkScripts        default true; false skips the extra-scripts check
 *   allowScripts        scripts allowed besides codebase:check (default ['dev'])
 *   dependenciesMessage overrides the npm-dependencies message
 */

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ codePrefix?: string, label?: string, checkScripts?: boolean, allowScripts?: string[], dependenciesMessage?: string }} options
 */
export default function harnessOnlyPackage(ctx, options = {}) {
  const pkg = ctx.readJson('package.json');
  if (!pkg) return; // manifest-integrity already reported it
  const prefix = options.codePrefix || 'harness';
  const label = options.label || 'This scaffold';
  const allowed = new Set(['codebase:check', ...(options.allowScripts || ['dev'])]);

  if (options.checkScripts !== false) {
    const extraScripts = Object.keys(pkg.scripts || {}).filter((name) => !allowed.has(name));
    if (extraScripts.length > 0) {
      ctx.error(
        `${prefix}-extra-scripts`,
        `${label} keeps only the codebase:check harness and the static dev server scripts. Remove: ${extraScripts.join(', ')}.`,
        'package.json',
      );
    }
  }
  if (Object.keys(pkg.dependencies || {}).length || Object.keys(pkg.devDependencies || {}).length) {
    ctx.error(
      `${prefix}-npm-dependencies`,
      options.dependenciesMessage || `${label} must not add npm dependencies. Use relative modules or browser ESM CDN URLs.`,
      'package.json',
    );
  }
}
