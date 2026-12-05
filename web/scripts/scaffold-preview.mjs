#!/usr/bin/env node
/**
 * scaffold-preview — a zero-dependency local gallery + static preview server
 * for scaffolds and generated games. Lets you SEE and PLAY the templates (and
 * anything the studio generates) with no keys, no npm install, no services.
 *
 * Usage:
 *   node web/scripts/scaffold-preview.mjs [--port 4321] [--projects <dir>]
 *
 * Then open http://localhost:4321 — the gallery lists every scaffold, shows a
 * live thumbnail for static-preview ones, and a Play button that opens the
 * game full-screen. Generated projects (folders with an index.html) under the
 * --projects dir (default web/backend/generated-projects) show up too.
 *
 * Pure helpers are exported for tests (see scaffold-preview.test.mjs); only the
 * CLI block at the bottom starts a server.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { presetScaffoldIds, resolveScaffoldSource } from '../backend/services/scaffoldPresets.js';
import { KIT_ROOT, kitFilesOf } from '../backend/agent/scaffoldManifest.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};

/** MIME type for a file path (defaults to octet-stream). @param {string} filePath */
export function contentType(filePath) {
  return MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
}

/**
 * Resolve a URL path to a real file inside rootDir, or null if it escapes
 * (path traversal) or does not exist. A trailing directory resolves to its
 * index.html. This is the security boundary — everything served goes through here.
 * @param {string} rootDir absolute directory the request is scoped to
 * @param {string} urlPath the (already URL-decoded) path after the mount point
 * @returns {string | null}
 */
export function resolveStaticPath(rootDir, urlPath) {
  const root = path.resolve(rootDir);
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const candidate = path.resolve(root, clean);
  // Containment check — candidate must be root itself or strictly inside it.
  if (candidate !== root && !candidate.startsWith(root + path.sep)) return null;
  let target = candidate;
  try {
    const stat = fs.statSync(target);
    if (stat.isDirectory()) target = path.join(target, 'index.html');
  } catch {
    return null;
  }
  return fs.existsSync(target) && fs.statSync(target).isFile() ? target : null;
}

/**
 * Read a scaffold's manifest + a one-line description. Returns null if the dir
 * is not a valid scaffold (no manifest). A preset base (manifest.presets) is
 * not itself playable; pass `presetId` to describe one of its presets, whose
 * `overlayDir` is served in front of the base.
 * @param {string} scaffoldDir
 * @param {string} [presetId] routing id of a preset of this base
 */
export function readScaffoldMeta(scaffoldDir, presetId) {
  const manifestPath = path.join(scaffoldDir, '.codebase', 'scaffold-manifest.json');
  if (!fs.existsSync(manifestPath)) return null;
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return null;
  }
  if (presetId) {
    const { preset } = resolveScaffoldSource(presetId);
    const overlayDir = path.join(scaffoldDir, 'presets', preset);
    if (!fs.existsSync(path.join(overlayDir, 'index.html'))) return null;
    return {
      id: presetId,
      dir: scaffoldDir,
      overlayDir,
      serveDir: scaffoldDir,
      kitFiles: kitFilesOf(manifest),
      needsBuild: false,
      buildOutput: null,
      framework: manifest.framework || 'unknown',
      previewMode: manifest.previewMode || 'static',
      entry: manifest.expectedEntry || 'index.html',
      description: firstContextLine(scaffoldDir),
    };
  }
  // Vite-tier scaffolds are only playable once built: their source index.html
  // points at /src/main.js, which needs the bundler. Serve dist/ when it exists
  // and flag "needs build" when it doesn't, rather than serving a broken page.
  const buildOutput = manifest.buildOutput || null;
  const builtDir = buildOutput ? path.join(scaffoldDir, buildOutput) : null;
  const isBuilt = !!builtDir && fs.existsSync(path.join(builtDir, 'index.html'));
  return {
    id: manifest.scaffoldId || path.basename(scaffoldDir),
    dir: scaffoldDir,
    serveDir: isBuilt ? builtDir : scaffoldDir,
    // Shared helpers (engine kernels, SFX) are not in the scaffold directory;
    // serving an unbuilt scaffold resolves them from the kit like a project would.
    kitFiles: isBuilt ? [] : kitFilesOf(manifest),
    needsBuild: !!buildOutput && !isBuilt,
    buildOutput,
    framework: manifest.framework || 'unknown',
    previewMode: manifest.previewMode || 'static',
    entry: manifest.expectedEntry || 'index.html',
    description: firstContextLine(scaffoldDir),
  };
}

/** Pull a human description from CONTEXT.md's "What we're building" line. @param {string} dir */
export function firstContextLine(dir) {
  const ctx = path.join(dir, 'CONTEXT.md');
  if (!fs.existsSync(ctx)) return '';
  const lines = fs.readFileSync(ctx, 'utf8').split('\n');
  const idx = lines.findIndex((l) => /what we'?re building/i.test(l));
  if (idx === -1) return '';
  for (let i = idx + 1; i < lines.length && i < idx + 4; i++) {
    const t = lines[i].trim();
    if (t && !t.startsWith('#')) return t.replace(/`/g, '');
  }
  return '';
}

/**
 * Discover all playable scaffolds under scaffoldingDir. A preset base
 * (scaffold-3d) is listed once per preset under the preset's routing id.
 * @param {string} scaffoldingDir
 */
export function discoverScaffolds(scaffoldingDir) {
  if (!fs.existsSync(scaffoldingDir)) return [];
  return fs.readdirSync(scaffoldingDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && e.name.startsWith('scaffold-'))
    .flatMap((e) => {
      const dir = path.join(scaffoldingDir, e.name);
      const presetIds = presetScaffoldIds(e.name);
      return presetIds.length > 0
        ? presetIds.map((id) => readScaffoldMeta(dir, id))
        : [readScaffoldMeta(dir)];
    })
    .filter((m) => m !== null)
    .sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Resolve a request path against a scaffold's serving roots: the preset
 * overlay first (its index.html / src/main.js win), then the base.
 * @param {{ serveDir: string, overlayDir?: string }} meta
 * @param {string} urlPath
 * @returns {string | null}
 */
export function resolveScaffoldFile(meta, urlPath) {
  for (const root of [meta.overlayDir, meta.serveDir]) {
    if (!root) continue;
    const file = resolveStaticPath(root, urlPath);
    if (file) return file;
  }
  const rel = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const kit = (meta.kitFiles || []).find((f) => f.to === rel);
  return kit ? resolveStaticPath(KIT_ROOT, `/${kit.from}`) : null;
}

/** Discover generated projects (dirs containing index.html). @param {string} projectsDir */
export function discoverProjects(projectsDir) {
  if (!projectsDir || !fs.existsSync(projectsDir)) return [];
  return fs.readdirSync(projectsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && fs.existsSync(path.join(projectsDir, e.name, 'index.html')))
    .map((e) => ({ id: e.name, dir: path.join(projectsDir, e.name) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** One scaffold/project card. @param {{id:string, framework?:string, previewMode?:string, description?:string}} item @param {string} href */
function card(item, href) {
  const isStatic = (item.previewMode || 'static') === 'static' && !item.needsBuild;
  const thumb = isStatic
    ? `<div class="thumb"><iframe src="${href}" loading="lazy" tabindex="-1" title="${esc(item.id)} preview"></iframe></div>`
    : item.needsBuild
      ? `<div class="thumb needs-build"><span>run <code>npm install &amp;&amp; npm run build</code><br>in ${esc(item.id)}/</span></div>`
      : `<div class="thumb needs-build"><span>needs the full app<br>(build/dev server)</span></div>`;
  const badge = item.framework ? `<span class="badge">${esc(item.framework)}</span>` : '';
  const play = isStatic ? `<a class="play" href="${href}" target="_blank" rel="noopener">▶ Play</a>` : '';
  return `<article class="card">
    ${thumb}
    <div class="meta">
      <h3>${esc(item.id)} ${badge}</h3>
      ${item.description ? `<p>${esc(item.description)}</p>` : ''}
      ${play}
    </div>
  </article>`;
}

/**
 * Render the gallery HTML.
 * @param {{scaffolds: any[], projects: any[]}} data
 */
export function renderGallery({ scaffolds, projects }) {
  const scaffoldCards = scaffolds.map((s) => card(s, `/preview/scaffold/${encodeURIComponent(s.id)}/`)).join('\n');
  const projectCards = projects.map((p) => card({ ...p, previewMode: 'static' }, `/preview/project/${encodeURIComponent(p.id)}/`)).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width, initial-scale=1"/>
<title>Codebase — Local Preview Gallery</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, sans-serif; background: #0b0b12; color: #e5e7eb; }
  header { padding: 28px 32px 8px; }
  header h1 { margin: 0; font-size: 26px; color: #22d3ee; }
  header p { margin: 6px 0 0; color: #94a3b8; font-size: 14px; }
  h2 { padding: 0 32px; margin: 28px 0 8px; font-size: 15px; text-transform: uppercase; letter-spacing: 1px; color: #64748b; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 18px; padding: 8px 32px 32px; }
  .card { background: #14141f; border: 1px solid #24243a; border-radius: 12px; overflow: hidden; display: flex; flex-direction: column; }
  .thumb { position: relative; aspect-ratio: 16/10; background: #000; overflow: hidden; }
  .thumb iframe { position: absolute; top: 0; left: 0; width: 200%; height: 200%; border: 0; transform: scale(0.5); transform-origin: top left; pointer-events: none; }
  .thumb.needs-build { display: flex; align-items: center; justify-content: center; color: #475569; font-size: 13px; text-align: center; }
  .meta { padding: 12px 14px 14px; }
  .meta h3 { margin: 0 0 6px; font-size: 15px; color: #e5e7eb; display: flex; align-items: center; gap: 8px; }
  .badge { font-size: 10px; font-weight: 600; color: #a5b4fc; background: #1e1b4b; padding: 2px 7px; border-radius: 999px; letter-spacing: 0.5px; }
  .meta p { margin: 0 0 10px; font-size: 13px; color: #94a3b8; line-height: 1.4; }
  .play { display: inline-block; background: #22d3ee; color: #06121a; font-weight: 700; font-size: 13px; text-decoration: none; padding: 6px 14px; border-radius: 8px; }
  .play:hover { background: #67e8f9; }
  .empty { padding: 8px 32px 32px; color: #64748b; }
</style></head><body>
<header>
  <h1>Codebase — Local Preview Gallery</h1>
  <p>Static preview of every scaffold and generated game. No keys, no build, no services. Live thumbnails auto-run; click Play to open full-screen.</p>
</header>
<h2>Scaffolds (${scaffolds.length})</h2>
<div class="grid">${scaffoldCards || '<p class="empty">No scaffolds found.</p>'}</div>
<h2>Generated games (${projects.length})</h2>
${projects.length ? `<div class="grid">${projectCards}</div>` : '<p class="empty">None yet — point --projects at a folder of generated game outputs.</p>'}
</body></html>`;
}

/**
 * Build the HTTP server. Routes: `/` → gallery; `/preview/{scaffold|project}/{id}/*`
 * → static files scoped to that directory (traversal-guarded).
 * @param {{scaffoldingDir: string, projectsDir: string}} opts
 */
export function createServer({ scaffoldingDir, projectsDir }) {
  return http.createServer((req, res) => {
    const url = req.url || '/';
    if (url === '/' || url.startsWith('/?')) {
      const body = renderGallery({
        scaffolds: discoverScaffolds(scaffoldingDir),
        projects: discoverProjects(projectsDir),
      });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
      return;
    }
    const m = url.match(/^\/preview\/(scaffold|project)\/([^/]+)(\/.*)?$/);
    if (m) {
      const [, kind, rawId, rest = '/'] = m;
      const id = decodeURIComponent(rawId);
      let file = null;
      if (kind === 'scaffold') {
        // Look the id up in the discovered set (a preset id has no directory
        // of its own); serving roots come from the meta, dist/ for Vite tier.
        const meta = discoverScaffolds(scaffoldingDir).find((s) => s.id === id);
        file = meta ? resolveScaffoldFile(meta, rest || '/') : null;
      } else {
        // Resolve the id to a real subdirectory (guard against id traversal too).
        const idDir = resolveDir(projectsDir, id);
        file = idDir && resolveStaticPath(idDir, rest || '/');
      }
      if (!file) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'content-type': contentType(file), 'cache-control': 'no-store' });
      fs.createReadStream(file).pipe(res);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
  });
}

/** Resolve a single-segment id to a real directory inside base, or null. */
function resolveDir(base, id) {
  const root = path.resolve(base);
  const dir = path.resolve(root, id);
  if (dir !== root && !dir.startsWith(root + path.sep)) return null;
  return fs.existsSync(dir) && fs.statSync(dir).isDirectory() ? dir : null;
}

// ── CLI ──────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const args = { port: 4321 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--port') args.port = Number(argv[++i]);
    else if (argv[i] === '--projects') args.projects = argv[++i];
    else if (argv[i] === '--scaffolding') args.scaffolding = argv[++i];
  }
  return args;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const webRoot = path.resolve(here, '..');
  const args = parseArgs(process.argv.slice(2));
  const scaffoldingDir = args.scaffolding ? path.resolve(args.scaffolding) : path.join(webRoot, 'scaffolding');
  const projectsDir = args.projects ? path.resolve(args.projects) : path.join(webRoot, 'backend', 'generated-projects');
  const server = createServer({ scaffoldingDir, projectsDir });
  server.listen(args.port, () => {
    console.log(`\n  Codebase preview gallery → http://localhost:${args.port}`);
    console.log(`  scaffolds: ${scaffoldingDir}`);
    console.log(`  projects:  ${projectsDir}\n`);
  });
}
