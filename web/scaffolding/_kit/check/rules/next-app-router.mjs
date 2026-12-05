// @ts-check
/**
 * next-app-router — the Next.js App Router scaffold's shape and the source
 * patterns that break its preview: no root index.html or Vite entry, the
 * app/page.tsx + app/layout.tsx pair present, no /api/placeholder image
 * sources (that path is the platform's in previews), no next/font/google
 * (sandboxes have no outbound font access), no JSX event-handler props in a
 * Server Component, and every literal redirect() target resolving to a page.
 *
 * The `missing-next-redirect-target` code and message are matched by the
 * engine's repair guidance — keep them byte-identical.
 */

function hasUseClientDirective(source) {
  let offset = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (offset < source.length) {
    const rest = source.slice(offset);
    const whitespace = rest.match(/^\s+/)?.[0] || '';
    offset += whitespace.length;
    if (source.startsWith('//', offset)) {
      const newline = source.indexOf('\n', offset + 2);
      offset = newline === -1 ? source.length : newline + 1;
      continue;
    }
    if (source.startsWith('/*', offset)) {
      const close = source.indexOf('*/', offset + 2);
      if (close === -1) return false;
      offset = close + 2;
      continue;
    }
    break;
  }
  return /^(?:"use client"|'use client')\s*;?/.test(source.slice(offset));
}

function nextRoutePattern(ctx, file) {
  const normalized = ctx.rel(file);
  if (!/^app\/.+\/page\.[cm]?[jt]sx?$/.test(normalized) && !/^app\/page\.[cm]?[jt]sx?$/.test(normalized)) {
    return null;
  }
  const segments = normalized
    .replace(/^app\/?/, '')
    .replace(/\/page\.[cm]?[jt]sx?$/, '')
    .split('/')
    .filter(Boolean)
    .filter((segment) => !/^\(.+\)$/.test(segment));
  return segments.map((segment) => {
    if (/^\[\[\.\.\..+\]\]$/.test(segment)) return '(?:/.*)?';
    if (/^\[\.\.\..+\]$/.test(segment)) return '/.+';
    if (/^\[.+\]$/.test(segment)) return '/[^/]+';
    return `/${segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
  }).join('') || '/';
}

/** @param {import('../lib.mjs').CheckContext} ctx */
function checkLiteralRedirectTargets(ctx) {
  const pagePatterns = ctx.walk('app')
    .map((file) => nextRoutePattern(ctx, file))
    .filter(Boolean)
    .map((pattern) => new RegExp(`^${pattern}$`));
  const redirectRe = /\bredirect\s*\(\s*(["'`])(\/[^"'`?#]*)\1\s*\)/g;
  for (const file of ctx.walk('app').filter((candidate) => /\.[cm]?[jt]sx?$/.test(candidate))) {
    const source = ctx.read(file);
    for (const match of source.matchAll(redirectRe)) {
      const target = match[2].replace(/\/+$/, '') || '/';
      if (pagePatterns.some((pattern) => pattern.test(target))) continue;
      ctx.error(
        'missing-next-redirect-target',
        `Literal redirect target "${target}" does not resolve to an App Router page.`,
        file,
        'Create the destination page (route groups do not change its URL) or redirect to an existing route.',
      );
    }
  }
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function nextAppRouter(ctx) {
  if (ctx.exists('index.html')) {
    ctx.error('next-root-index', 'Next scaffolds do not use a root index.html.', 'index.html');
  }
  for (const file of ['app/page.tsx', 'app/layout.tsx']) {
    if (!ctx.exists(file)) ctx.error('missing-next-file', `Expected Next scaffold file is missing: ${file}`, file);
  }
  if (ctx.exists('src/main.tsx') || ctx.exists('src/main.js')) {
    ctx.error('next-vite-entry', 'Next scaffolds should not add Vite-style src/main entry files.', 'src/main.*');
  }
  const sourceRoots = ['app', 'components', 'lib', 'src'];
  for (const file of sourceRoots.flatMap((dir) => ctx.walk(dir)).filter((candidate) => /\.[cm]?[jt]sx?$/.test(candidate))) {
    const source = ctx.read(file);
    if (/\/api\/placeholder\b/.test(source)) {
      ctx.error(
        'reserved-preview-placeholder-route',
        'Do not load image placeholders from /api/placeholder; /api belongs to the Codebase platform in previews.',
        file,
        'Use data-codebase-placeholder-path with no src until the image is generated.',
      );
    }
    if (/from\s+['"]next\/font\/google['"]/.test(source)) {
      ctx.error(
        'sandbox-google-font-import',
        'Do not import next/font/google in generated projects; preview and build sandboxes do not guarantee outbound font access.',
        file,
        'Use a strong system font stack or next/font/local only when the font files already exist.',
      );
    }
    if (
      /\.[jt]sx$/.test(file)
      && !hasUseClientDirective(source)
      && /\bon(?:Click|Submit|Change|Input|KeyDown|KeyUp|Focus|Blur|PointerDown|PointerUp|MouseDown|MouseUp)\s*=/.test(source)
    ) {
      ctx.error(
        'next-server-component-event-handler',
        'A Next.js Server Component cannot render JSX event-handler props.',
        file,
        'Move the interactive subtree into a dedicated "use client" component, or add "use client" to this file only when it does not export metadata or use server-only APIs.',
      );
    }
  }
  checkLiteralRedirectTargets(ctx);
}
