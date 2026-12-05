// @ts-check
/**
 * vanilla-conventions — the buildless browser app stays buildless (no
 * TypeScript source, no bundler config) and, when it ships the full vanilla
 * primitives (router / store / dom helpers / style layers), uses them the way
 * they work: SVG markup goes through el({ html }), every dom.js helper a
 * module calls is imported, the shared .modal fits a short viewport, query
 * parameters come from ctx.query, and the four style layers stay present.
 *
 * Options:
 *   label       how the scaffold names itself in messages ("Vanilla")
 *   primitives  true when src/dom.js, src/router.js and styles/ exist (the
 *               full scaffold); false for the single-file minimal variant
 */

/** @param {string} source @param {string} selector */
function findCssRule(source, selector) {
  for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (match[1].split(',').some((item) => item.trim() === selector)) return match[2];
  }
  return '';
}

/** @param {string} value */
function isViewportMaxHeight(value) {
  const text = value.trim();
  if (/^\d+(?:\.\d+)?(?:d|s|l)?vh$/i.test(text)) return true;
  if (!/^(?:calc|min|max|clamp)\(/i.test(text) || !/(?:d|s|l)?vh/i.test(text)) return false;

  let depth = 0;
  let opened = false;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === '(') { depth += 1; opened = true; }
    else if (text[index] === ')') depth -= 1;
    if (depth < 0 || (opened && depth === 0 && index < text.length - 1)) return false;
  }
  return depth === 0;
}

/** @param {import('../lib.mjs').CheckContext} ctx */
function checkMarkupTextChildren(ctx) {
  const markupStringRe = /(['"`])<svg\b/gi;
  for (const file of ctx.walk('src').filter((f) => f.endsWith('.js'))) {
    const source = ctx.read(file);
    for (const match of source.matchAll(markupStringRe)) {
      const before = source.slice(Math.max(0, (match.index || 0) - 240), match.index || 0);
      if (!/\bel\s*\([^;]*$/is.test(before)) continue;
      if (/(?:\bhtml\s*:|\.innerHTML\s*=|insertAdjacentHTML\s*\([^,]+,\s*)\s*$/i.test(before)) continue;
      ctx.error(
        'vanilla-svg-rendered-as-text',
        'SVG markup in a JavaScript string will render as text when passed as an el() child.',
        file,
        'Use el(tag, { html: `<svg ...>...</svg>` }) for trusted static markup, or construct SVG DOM nodes.',
      );
      break;
    }
  }
}

/** @param {import('../lib.mjs').CheckContext} ctx */
function checkDomHelperImports(ctx) {
  const helperUsage = new Map([
    ['$$', /\$\$\s*\(/],
    ['$', /(^|[^\w$])\$\s*\(/m],
    ['el', /\bel\s*\(/],
    ['mount', /\bmount\s*\(/],
    ['on', /\bon\s*\(/],
  ]);

  for (const file of ctx.walk('src').filter((f) => f.endsWith('.js') && !f.endsWith('/dom.js'))) {
    const source = ctx.read(file);
    const match = source.match(/import\s*\{([^}]+)\}\s*from\s*['"][^'"]*\/dom\.js['"]/);
    if (!match) continue;

    const imported = new Set(
      match[1]
        .split(',')
        .map((name) => name.trim().split(/\s+as\s+/)[0])
        .filter(Boolean),
    );

    for (const [helper, usageRe] of helperUsage) {
      if (usageRe.test(source) && !imported.has(helper)) {
        ctx.error(
          'vanilla-missing-dom-helper-import',
          `${file} uses ${helper}() without importing it from dom.js.`,
          file,
          `Add ${helper} to the existing named import from dom.js.`,
        );
      }
    }
  }
}

/** @param {import('../lib.mjs').CheckContext} ctx */
function checkModalViewportContainment(ctx) {
  const file = 'styles/components.css';
  const rule = findCssRule(ctx.read(file), '.modal');
  const maxHeights = [...rule.matchAll(/(?:^|;)\s*max-height\s*:\s*([^;]+)/gi)].map((match) => match[1]);
  const scrollsInternally = /(?:^|;)\s*overflow-y\s*:\s*auto\s*(?:;|$)/i.test(rule);
  if (maxHeights.some(isViewportMaxHeight) && scrollsInternally) return;

  ctx.error(
    'vanilla-modal-viewport-containment',
    'The shared .modal must keep actions reachable inside short preview viewports.',
    file,
    'Use a complete viewport-relative max-height such as calc(100dvh - (2 * var(--space-4))) plus overflow-y: auto.',
  );
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ label?: string, primitives?: boolean }} options
 */
export default function vanillaConventions(ctx, options = {}) {
  const label = options.label || 'Vanilla';

  for (const file of ctx.walk('.')) {
    if ((file.endsWith('.ts') || file.endsWith('.tsx')) && !file.endsWith('.d.ts')) {
      ctx.error(
        'vanilla-typescript-source',
        `${label} runs directly in the browser. Do not add TypeScript/TSX source files.`,
        file,
        'Use .js with // @ts-check and JSDoc types.',
      );
    }
  }
  for (const file of ['vite.config.js', 'vite.config.ts', 'webpack.config.js', 'rollup.config.js', 'esbuild.config.js']) {
    if (ctx.exists(file)) {
      ctx.error('vanilla-build-config', `${label} must stay buildless; remove bundler config.`, file);
    }
  }

  if (!options.primitives) return;

  checkMarkupTextChildren(ctx);
  checkDomHelperImports(ctx);
  checkModalViewportContainment(ctx);
  for (const file of ctx.walk('src').filter((entry) => entry.endsWith('.js'))) {
    if (/\bctx\.path\.split\(\s*['"]\?['"]\s*\)/.test(ctx.read(file))) {
      ctx.error(
        'vanilla-query-from-route-path',
        'The router passes a query-free ctx.path, so splitting ctx.path cannot recover hash query parameters.',
        file,
        'Read parameters from ctx.query, for example `const noteId = ctx.query.get("id")`.',
      );
    }
  }
  for (const file of ['styles/tokens.css', 'styles/base.css', 'styles/components.css', 'styles/app.css']) {
    if (!ctx.exists(file)) ctx.error('missing-style-layer', `Expected style layer is missing: ${file}`, file);
  }
}
