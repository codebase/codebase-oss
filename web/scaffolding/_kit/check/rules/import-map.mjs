// @ts-check
/**
 * import-map — the zero-build Three.js tier resolves `three` through a local
 * import map: index.html declares one, it is valid JSON, it maps "three", it
 * points at no CDN, and the vendored build it points at is on disk.
 */

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function importMap(ctx) {
  const html = ctx.read('index.html');
  const match = html.match(/<script[^>]*type=["']importmap["'][^>]*>([\s\S]*?)<\/script>/i);
  if (!match) {
    ctx.error(
      'missing-import-map',
      'index.html must declare an <script type="importmap"> mapping "three" to the vendored build.',
      'index.html',
      'Three.js is an ES module with no global; without an import map `import ... from "three"` cannot resolve.',
    );
  } else {
    let imports = null;
    try {
      imports = JSON.parse(match[1]).imports || {};
    } catch {
      ctx.error('malformed-import-map', 'The <script type="importmap"> in index.html is not valid JSON.', 'index.html');
    }
    if (imports) {
      if (!Object.keys(imports).includes('three')) {
        ctx.error('import-map-missing-three', 'The import map must map "three" to ./vendor/three.module.js.', 'index.html');
      }
      for (const value of Object.values(imports)) {
        if (/^https?:\/\//i.test(String(value))) {
          ctx.error('import-map-cdn', `Import map points "three" at a remote URL (${value}); CDN URLs 404 in the preview. Vendor it locally.`, 'index.html');
        }
      }
    }
  }

  if (!ctx.exists('vendor/three.module.js')) {
    ctx.error('missing-vendored-three', 'vendor/three.module.js is missing — the engine cannot load.', 'vendor/three.module.js');
  }
  if (!ctx.exists('vendor/three.core.js')) {
    ctx.error('missing-vendored-three-core', 'vendor/three.core.js is missing — three.module.js imports it.', 'vendor/three.core.js');
  }
}
