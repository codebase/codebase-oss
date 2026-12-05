// @ts-check
/**
 * vite-build — the bundled tier's wiring: `build: vite build`, the
 * dependencies the game imports stay declared, index.html is the Vite entry
 * (no import map, no CDN script, no dist/ reference) and vite.config.js sets
 * `base: './'` so the preview can serve dist/ from a nested path.
 *
 * Options: dependencies — package names that must stay in dependencies.
 */

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ dependencies?: string[] }} options
 */
export default function viteBuild(ctx, options = {}) {
  const pkg = ctx.readJson('package.json');
  if (pkg) {
    if (pkg.scripts?.build !== 'vite build') {
      ctx.error('missing-build-script', 'This is a Vite-tier scaffold: package.json must expose "build": "vite build".', 'package.json');
    }
    const deps = new Set(Object.keys(pkg.dependencies || {}));
    for (const dep of options.dependencies || []) {
      if (!deps.has(dep)) {
        ctx.error('missing-dependency', `"${dep}" must stay in package.json dependencies — the game imports it.`, 'package.json');
      }
    }
  }

  const html = ctx.read('index.html');
  if (!/<script[^>]*type=["']module["'][^>]*src=["']\/src\/main\.js["']/.test(html)) {
    ctx.error('missing-source-entry-reference', 'index.html must load /src/main.js as a module — that is the Vite entry.', 'index.html');
  }
  if (/type=["']importmap["']/.test(html)) {
    ctx.error(
      'importmap-in-vite-tier',
      'This tier bundles through Vite; an import map here shadows the bundler and breaks the build.',
      'index.html',
      'Import maps belong to the zero-build tier (scaffold-3d-arena and friends).',
    );
  }
  if (/<script[^>]+src=["']https?:\/\//i.test(html)) {
    ctx.error('cdn-script', 'A CDN <script> will 404 in the preview sandbox. Add the package to package.json and import it.', 'index.html');
  }
  if (/dist\//i.test(html)) {
    ctx.error('source-index-references-dist', 'Source index.html must not reference dist/ assets — Vite injects them at build time.', 'index.html');
  }

  const vite = ctx.read('vite.config.js');
  if (!vite) {
    ctx.error('missing-vite-config', 'vite.config.js is missing.', 'vite.config.js');
  } else if (!/base:\s*['"]\.\/['"]/.test(vite)) {
    ctx.error('vite-absolute-base', "vite.config.js must set base: './' — the preview serves dist/ from a nested path and absolute /assets URLs 404 there.", 'vite.config.js');
  }
}
