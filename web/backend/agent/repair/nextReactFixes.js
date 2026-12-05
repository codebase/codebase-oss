/**
 * Deterministic Next.js and React repairs: hydration mismatches, the
 * static-export prerender crash, a nuked PostCSS config, error-boundary
 * directives, and preview-portable client routers.
 */
import path from 'path';
import { promises as fs } from 'fs';
import ts from 'typescript';
import { collectSourceFiles } from './sourceScan.js';

export const HYDRATION_MISMATCH_RE =
  /\bbrowser-runtime-error\b[\s\S]*hydrated but some attributes/i;

export const TEXT_HYDRATION_MISMATCH_RE =
  /\bbrowser-runtime-error\b[\s\S]*hydration failed because the server rendered (?:html|text) (?:didn't|did not) match(?: the client)?/i;

const PREVIEW_PATH_NORMALIZER = '(usePathname().replace(/^\\/preview\\/[^/]+/, "") || "/")';

export async function repairPreviewPathnameHydration(projectDir) {
  const changed = [];
  for (const full of await collectSourceFiles(projectDir)) {
    let src;
    try { src = await fs.readFile(full, 'utf-8'); } catch { continue; }
    if (!/\busePathname\(\)/.test(src) || src.includes('replace(/^\\/preview\\/[^/]+/')) continue;
    const next = src.replace(/\busePathname\(\)/g, PREVIEW_PATH_NORMALIZER);
    if (next === src) continue;
    try { await fs.writeFile(full, next); } catch { continue; }
    changed.push(path.relative(projectDir, full));
  }
  if (changed.length === 0) return null;
  return {
    file: changed[0],
    note: `normalized preview-prefixed usePathname() in ${changed.join(', ')}`,
  };
}

async function repairUtcCalendarHydration(projectDir) {
  const changed = [];
  for (const full of await collectSourceFiles(projectDir)) {
    let src;
    try { src = await fs.readFile(full, 'utf-8'); } catch { continue; }
    // Date instances represent the same instant on the server and client, but
    // local calendar getters can produce different rendered days/months when
    // the runtimes use different time zones. A text hydration mismatch is
    // already proven here, so make only those calendar reads explicitly UTC.
    // Locale formatters and arbitrary date construction stay model-owned.
    const sourceFile = ts.createSourceFile(
      full,
      src,
      ts.ScriptTarget.Latest,
      true,
      /\.[jt]sx$/i.test(full) ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
    );
    const dateVariables = new Set();
    const unsafeReassignments = new Set();
    const isNewDate = (node) => ts.isNewExpression(node)
      && ts.isIdentifier(node.expression)
      && node.expression.text === 'Date';
    const findDateVariables = (node) => {
      if (
        ts.isVariableDeclaration(node)
        && ts.isIdentifier(node.name)
        && node.initializer
        && isNewDate(node.initializer)
      ) {
        dateVariables.add(node.name.text);
      } else if (
        ts.isBinaryExpression(node)
        && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isIdentifier(node.left)
        && dateVariables.has(node.left.text)
        && !isNewDate(node.right)
      ) {
        unsafeReassignments.add(node.left.text);
      }
      ts.forEachChild(node, findDateVariables);
    };
    findDateVariables(sourceFile);
    for (const name of unsafeReassignments) dateVariables.delete(name);

    const utcMethods = new Map([
      ['getFullYear', 'getUTCFullYear'],
      ['getMonth', 'getUTCMonth'],
      ['getDate', 'getUTCDate'],
    ]);
    const replacements = [];
    const findCalendarReads = (node) => {
      if (
        ts.isCallExpression(node)
        && node.arguments.length === 0
        && ts.isPropertyAccessExpression(node.expression)
        && ts.isIdentifier(node.expression.expression)
        && dateVariables.has(node.expression.expression.text)
        && utcMethods.has(node.expression.name.text)
      ) {
        replacements.push({
          start: node.expression.name.getStart(sourceFile),
          end: node.expression.name.end,
          value: utcMethods.get(node.expression.name.text),
        });
      }
      ts.forEachChild(node, findCalendarReads);
    };
    findCalendarReads(sourceFile);
    const next = replacements
      .sort((a, b) => b.start - a.start)
      .reduce((text, replacement) => (
        text.slice(0, replacement.start) + replacement.value + text.slice(replacement.end)
      ), src);
    if (next === src) continue;
    try { await fs.writeFile(full, next); } catch { continue; }
    changed.push(path.relative(projectDir, full));
  }
  if (changed.length === 0) return null;
  return {
    file: changed[0],
    note: `made rendered calendar getters UTC in ${changed.join(', ')}`,
  };
}

function normalizeSimpleReactTitleChildren(source) {
  const sourceFile = ts.createSourceFile(
    'hydration.tsx',
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const isSimpleExpression = (node) => {
    if (ts.isIdentifier(node)) return true;
    return ts.isPropertyAccessExpression(node) && isSimpleExpression(node.expression);
  };
  const replacements = [];
  const visit = (node) => {
    if (
      ts.isJsxElement(node)
      && ts.isIdentifier(node.openingElement.tagName)
      && node.openingElement.tagName.text === 'title'
    ) {
      const expressions = node.children.filter((child) => ts.isJsxExpression(child));
      const safeChildren = node.children.every((child) => (
        ts.isJsxText(child)
        || (ts.isJsxExpression(child) && child.expression && isSimpleExpression(child.expression))
      ));
      if (safeChildren && expressions.length >= 2) {
        const template = node.children.map((child) => {
          if (ts.isJsxExpression(child)) return `\${${child.expression.getText(sourceFile)}}`;
          return source.slice(child.pos, child.end)
            .replace(/[`\\]/g, '\\$&')
            .replace(/\$\{/g, '\\${');
        }).join('');
        replacements.push({
          start: node.openingElement.end,
          end: node.closingElement.pos,
          value: `{\`${template}\`}`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return replacements
    .sort((a, b) => b.start - a.start)
    .reduce((text, replacement) => (
      text.slice(0, replacement.start) + replacement.value + text.slice(replacement.end)
    ), source);
}

async function repairReactTitleHydration(projectDir) {
  const changed = [];
  for (const full of await collectSourceFiles(projectDir)) {
    let src;
    try { src = await fs.readFile(full, 'utf-8'); } catch { continue; }
    const next = normalizeSimpleReactTitleChildren(src);
    if (next === src) continue;
    try { await fs.writeFile(full, next); } catch { continue; }
    changed.push(path.relative(projectDir, full));
  }
  if (changed.length === 0) return null;
  return {
    file: changed[0],
    note: `collapsed multi-part React title children in ${changed.join(', ')}`,
  };
}

export async function repairNextTextHydration(projectDir) {
  const repairs = [];
  const utcRepair = await repairUtcCalendarHydration(projectDir);
  if (utcRepair) repairs.push(utcRepair);
  const titleRepair = await repairReactTitleHydration(projectDir);
  if (titleRepair) repairs.push(titleRepair);
  if (repairs.length === 0) return null;
  return {
    file: repairs.map((repair) => repair.file).join(', '),
    note: repairs.map((repair) => repair.note).join('; '),
  };
}

// A Next.js `next build` failure during STATIC EXPORT — the classic crash
// when generated apps render client-only providers (auth, useRouter, 3D) in
// the root layout, so prerendering a page (often /_not-found) throws a
// minified "Server Components render" error. The model can't reliably fix this
// (the message is opaque), so we deterministically opt the app out of static
// generation. Matches the prerender/export failure lines Next prints.
export const PRERENDER_EXPORT_CRASH_RE =
  /Error occurred prerendering page|Export encountered an error on [^\n]*exiting the build/i;

export const ACTIONABLE_PRERENDER_RE =
  /ReferenceError:\s*(?:location|window|document) is not defined|useSearchParams\(\) should be wrapped in a suspense boundary/i;

// The model sometimes overwrites the scaffold's postcss.config with an empty
// `module.exports = {}` (hallucinating "Next has built-in Tailwind support"),
// which drops the Tailwind PostCSS plugin and crashes `next dev`/`build` with
// "must export a `plugins` key". Restore the canonical Tailwind-v4 config.
export const POSTCSS_PLUGINS_ERR_RE =
  /custom PostCSS configuration must export a [`'"]?plugins[`'"]? key/i;

const CANONICAL_POSTCSS_CJS =
  'module.exports = {\n  plugins: {\n    "postcss-import": {},\n    "@tailwindcss/postcss": {},\n  },\n}\n';

const CANONICAL_POSTCSS_ESM =
  'export default {\n  plugins: {\n    "postcss-import": {},\n    "@tailwindcss/postcss": {},\n  },\n}\n';

/** Locate the Next.js App Router root layout (supports src/ and monorepos). */
async function findNextRootLayout(projectDir) {
  const direct = [
    'app/layout.tsx', 'app/layout.jsx', 'app/layout.js',
    'src/app/layout.tsx', 'src/app/layout.jsx',
  ];
  for (const rel of direct) {
    try { await fs.access(path.join(projectDir, rel)); return rel; } catch { /* next */ }
  }
  // Monorepo: apps/*/app/layout.* or packages/*/app/layout.*
  for (const base of ['apps', 'packages']) {
    let dirs = [];
    try { dirs = await fs.readdir(path.join(projectDir, base), { withFileTypes: true }); } catch { continue; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      for (const ext of ['tsx', 'jsx', 'js']) {
        const rel = path.join(base, d.name, 'app', `layout.${ext}`);
        try { await fs.access(path.join(projectDir, rel)); return rel; } catch { /* next */ }
      }
    }
  }
  return null;
}

/** Locate a postcss config (direct or monorepo apps/*, packages/*). */
async function findPostcssConfig(projectDir) {
  const names = ['postcss.config.js', 'postcss.config.cjs', 'postcss.config.mjs', 'postcss.config.ts'];
  for (const rel of names) {
    try { await fs.access(path.join(projectDir, rel)); return rel; } catch { /* next */ }
  }
  for (const base of ['apps', 'packages']) {
    let dirs = [];
    try { dirs = await fs.readdir(path.join(projectDir, base), { withFileTypes: true }); } catch { continue; }
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      for (const name of names) {
        const rel = path.join(base, d.name, name);
        try { await fs.access(path.join(projectDir, rel)); return rel; } catch { /* next */ }
      }
    }
  }
  return null;
}

/** Restore the Tailwind PostCSS config when the model nuked its plugins key. */
export async function repairPostcssConfig(projectDir) {
  const rel = await findPostcssConfig(projectDir);
  if (!rel) return null;
  const full = path.join(projectDir, rel);
  let src = '';
  try { src = await fs.readFile(full, 'utf-8'); } catch { return null; }
  if (/\bplugins\s*:/.test(src)) return null; // already has a plugins key — leave it
  const content = /\.(mjs|ts)$/.test(rel) ? CANONICAL_POSTCSS_ESM : CANONICAL_POSTCSS_CJS;
  try { await fs.writeFile(full, content); } catch { return null; }
  return { file: rel, note: `restored ${rel} Tailwind PostCSS plugins (model dropped the plugins key)` };
}

/** Opt the app out of static export (fixes the prerender crash). */
export async function repairPrerenderCrash(projectDir) {
  const layoutRel = await findNextRootLayout(projectDir);
  if (!layoutRel) return null;
  const layoutPath = path.join(projectDir, layoutRel);
  let src;
  try { src = await fs.readFile(layoutPath, 'utf-8'); } catch { return null; }
  if (/export\s+const\s+dynamic\s*=/.test(src)) return null; // already opted out

  const lines = src.split('\n');
  let insertAt = 0;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*import\b/.test(lines[i])) insertAt = i + 1;
  }
  lines.splice(insertAt, 0,
    '',
    '// Auto-repair: this app renders client-only providers in the root layout,',
    '// which crashes Next.js static export (prerendering pages like /_not-found).',
    '// Render dynamically instead of pre-generating.',
    'export const dynamic = "force-dynamic"',
  );
  try { await fs.writeFile(layoutPath, lines.join('\n')); } catch { return null; }
  return { file: layoutRel, note: `forced dynamic rendering in ${layoutRel} (static-export prerender crash)` };
}

export async function repairNextErrorBoundaryClientDirective(projectDir, haystack) {
  const match = haystack.match(/(?:\.\/)?(app\/(?:global-)?error\.(?:tsx|jsx|ts|js))\s+must be a Client Component/i);
  if (!match) return null;
  const relativePath = match[1];
  const fullPath = path.join(projectDir, relativePath);
  let source;
  try { source = await fs.readFile(fullPath, 'utf-8'); } catch { return null; }
  if (/^\s*["']use client["'];?/m.test(source.slice(0, 100))) return null;
  await fs.writeFile(fullPath, `"use client";\n\n${source}`);
  return {
    file: relativePath,
    note: `made ${relativePath} a required Next.js Client Component`,
  };
}
