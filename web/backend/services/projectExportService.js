import fs from 'fs/promises';
import path from 'path';
import {
  PLACEHOLDER_SVG,
  PUBLIC_PLACEHOLDER_ASSET,
  STATIC_PLACEHOLDER_ASSET,
  rewritePlaceholderImages,
} from '../agent/imagePlaceholder.js';

const SKIP_DIRS = new Set(['node_modules', '.git', '.next', '.cache', 'coverage', 'dist', 'out', 'build', '.codebase']);
const SKIP_FILES = new Set([
  '.DS_Store',
  '.npmrc',
  '.codebase-metadata.json',
  '.codebase-agent-owner.json',
  // Platform-owned guidance for the build agent, not the user's project.
  'AGENTS.md',
  'CONTEXT.md',
  'RULES.md',
  // The visual-editor bridge only does anything inside the workspace iframe.
  'preview-inspector.js',
]);

/** The rewritten files are small text files; a UTF-8 read is safe. */
const REWRITTEN_FILES = new Set(['index.html', 'app/layout.tsx', 'src/app/layout.tsx', 'package.json']);

const HTML_INSPECTOR_RE = /^[ \t]*<!--[^\n]*preview inspector[^\n]*-->[ \t]*\r?\n?/gim;
const HTML_INSPECTOR_SCRIPT_RE = /^[ \t]*<script[^>]*preview-inspector\.js[^>]*>\s*<\/script>[ \t]*\r?\n?/gim;
const JSX_INSPECTOR_COMMENT_RE = /^[ \t]*\{\/\*[^{}]*?preview inspector[\s\S]*?\*\/\}[ \t]*\r?\n?/gim;
const JSX_INSPECTOR_SCRIPT_RE = /^[ \t]*<Script[^>]*preview-inspector\.js[^>]*\/>[ \t]*\r?\n?/gm;
/** Source files that may carry placeholder <img> markup. */
const PLACEHOLDER_SOURCE_RE = /\.(?:html?|jsx?|tsx?|mjs|svelte|vue|astro)$/i;
const MAX_REWRITE_BYTES = 1_000_000;
const NEXT_SCRIPT_IMPORT_RE = /^import Script from ["']next\/script["'];?[ \t]*\r?\n/m;

function isSecretEnvFile(name) {
  return name === '.env' || (name.startsWith('.env.') && name !== '.env.example');
}

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function stripInspectorFromHtml(source) {
  return source.replace(HTML_INSPECTOR_RE, '').replace(HTML_INSPECTOR_SCRIPT_RE, '');
}

function stripInspectorFromLayout(source) {
  let out = source.replace(JSX_INSPECTOR_COMMENT_RE, '').replace(JSX_INSPECTOR_SCRIPT_RE, '');
  if (!/<Script\b/.test(out)) out = out.replace(NEXT_SCRIPT_IMPORT_RE, '');
  return out;
}

function stripPlatformScripts(source) {
  let pkg;
  try {
    pkg = JSON.parse(source);
  } catch {
    return source;
  }
  if (!pkg || typeof pkg !== 'object' || !pkg.scripts || !('codebase:check' in pkg.scripts)) return source;
  const { 'codebase:check': _dropped, ...scripts } = pkg.scripts;
  return `${JSON.stringify({ ...pkg, scripts }, null, 2)}\n`;
}

/**
 * Return what a file's content should look like in the export. Only the few
 * files the platform writes hooks into are rewritten; everything else is
 * streamed from disk untouched.
 */
export function exportContentFor(rel, source) {
  if (rel === 'index.html') return stripInspectorFromHtml(source);
  if (rel === 'app/layout.tsx' || rel === 'src/app/layout.tsx') return stripInspectorFromLayout(source);
  if (rel === 'package.json') return stripPlatformScripts(source);
  return source;
}

/** Collect the user-owned source needed to install, check, build, and deploy. */
export async function collectProjectExportFiles(root, dir = root, rel = '') {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink() || SKIP_DIRS.has(entry.name)) continue;
    if (SKIP_FILES.has(entry.name) || isSecretEnvFile(entry.name) || entry.name.endsWith('.log')) continue;

    const full = path.join(dir, entry.name);
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await collectProjectExportFiles(root, full, nextRel));
      continue;
    }
    if (!entry.isFile()) continue;
    const real = await fs.realpath(full);
    if (isInside(root, real)) files.push({ full, rel: nextRel });
  }
  return files;
}

export async function appendProjectSource(archive, projectPath) {
  const root = await fs.realpath(projectPath);
  const files = await collectProjectExportFiles(root);
  const present = new Set(files.map((file) => file.rel));
  const neededAssets = new Map();
  const usesPublicDir = files.some((file) => file.rel.startsWith('public/'));
  for (const file of files) {
    let source = null;
    if (REWRITTEN_FILES.has(file.rel)) {
      source = exportContentFor(file.rel, await fs.readFile(file.full, 'utf-8'));
    }
    if (PLACEHOLDER_SOURCE_RE.test(file.rel)) {
      const stat = await fs.stat(file.full);
      if (stat.size <= MAX_REWRITE_BYTES) {
        const original = source ?? await fs.readFile(file.full, 'utf-8');
        // An exported placeholder must render outside our preview: point it
        // at the image the user generated for that slot, or at a neutral
        // local placeholder, never at nothing.
        const rewritten = rewritePlaceholderImages(original, {
          exists: (rel) => present.has(rel),
          defaultAsset: usesPublicDir ? PUBLIC_PLACEHOLDER_ASSET : STATIC_PLACEHOLDER_ASSET,
        });
        for (const asset of rewritten.usedAssets) neededAssets.set(asset.file, asset);
        if (rewritten.source !== original || source !== null) source = rewritten.source;
      }
    }
    if (source !== null) archive.append(source, { name: file.rel });
    else archive.file(file.full, { name: file.rel });
  }
  let added = 0;
  for (const asset of neededAssets.values()) {
    if (present.has(asset.file)) continue;
    archive.append(PLACEHOLDER_SVG, { name: asset.file });
    added += 1;
  }
  return files.length + added;
}
