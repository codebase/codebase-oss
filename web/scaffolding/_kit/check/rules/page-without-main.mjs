// @ts-check
/**
 * page-without-main — every App Router page renders a <main> landmark, itself
 * or through a component it imports. The scaffolds ship one; models rewriting
 * app/page.tsx drop it (two of two Base builds on 2026-10-03), which costs the
 * app its main landmark in the Base App and Farcaster hosts and fails the
 * platform's own browser health check for scaffolds.
 */
import path from 'node:path';
import { stripComments } from '../lib.mjs';

const PAGE_RE = /(?:^|\/)page\.(?:tsx|jsx)$/;
const MAIN_RE = /<main[\s>]/;
const IMPORT_RE = /\bimport\s+[^'"]*?from\s*['"]([^'"]+)['"]/g;
const EXTENSIONS = ['', '.tsx', '.jsx', '/index.tsx', '/index.jsx'];

/** @param {import('../lib.mjs').CheckContext} ctx @param {string} importer @param {string} specifier */
function resolveComponent(ctx, importer, specifier) {
  let base = null;
  if (specifier.startsWith('@/')) base = specifier.slice(2);
  else if (specifier.startsWith('./') || specifier.startsWith('../')) base = path.posix.join(path.posix.dirname(importer), specifier);
  if (!base) return null;
  return EXTENSIONS.map((ext) => `${base}${ext}`).find((file) => ctx.exists(file)) || null;
}

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function pageWithoutMain(ctx) {
  if (!ctx.exists('app')) return;
  for (const page of ctx.walk('app').filter((file) => PAGE_RE.test(file))) {
    const code = stripComments(ctx.read(page));
    if (MAIN_RE.test(code)) continue;
    if (!/<[A-Za-z]/.test(code)) continue; // renders nothing (redirect / notFound pages)
    let viaComponent = false;
    for (const match of code.matchAll(IMPORT_RE)) {
      const target = resolveComponent(ctx, page, match[1]);
      if (target && MAIN_RE.test(stripComments(ctx.read(target)))) { viaComponent = true; break; }
    }
    if (viaComponent) continue;
    ctx.error(
      'page-without-main',
      `${page} renders no <main> landmark (neither itself nor a component it imports); the page loses its main landmark in the Base App and Farcaster hosts.`,
      page,
      'Wrap the page content in <main> (keep <header> and <footer> outside it), or render a component that does.',
    );
  }
}
