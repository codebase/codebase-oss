/**
 * The preview inspector, served by the host instead of shipped in projects.
 *
 * `preview-inspector.js` is the visual-editor bridge that runs inside the
 * workspace iframe (hover/select overlay, DOM walk, live token overrides).
 * Every scaffold used to copy it into the project (12 KB — 87 % of
 * vanilla-minimal's payload) and every export had to strip it back out.
 * It is platform behaviour, so the preview route now injects one `<script>`
 * into the HTML it serves and answers the script's URL from the single copy
 * in the kit. Projects and exports carry nothing.
 *
 * The URL sits below the project's preview prefix so it resolves on both the
 * legacy same-origin path and the per-project preview origin, and carries a
 * content hash so a new inspector never fights a cached one.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { KIT_ROOT } from '../../agent/scaffoldManifest.js';

/** Project-relative path the injected script loads; reserved, never a project file. */
export const PREVIEW_INSPECTOR_PATH = '__codebase/preview-inspector.js';

export const PREVIEW_INSPECTOR_FILE = path.join(KIT_ROOT, 'preview', 'preview-inspector.js');

/** @type {{ source: string, version: string } | null} */
let cached = null;

/** The inspector source and its content hash, read once per process. */
export function previewInspectorAsset() {
  if (!cached) {
    const source = fs.readFileSync(PREVIEW_INSPECTOR_FILE, 'utf8');
    cached = { source, version: createHash('sha1').update(source).digest('hex').slice(0, 8) };
  }
  return cached;
}

/** @param {string} projectId */
export function previewInspectorUrl(projectId) {
  return `/preview/${encodeURIComponent(projectId)}/${PREVIEW_INSPECTOR_PATH}?v=${previewInspectorAsset().version}`;
}

/** @param {string} projectId */
export function buildPreviewInspectorScript(projectId) {
  return `<script data-codebase-inspector src="${previewInspectorUrl(projectId)}" defer></script>`;
}

/**
 * Add the inspector `<script>` to a preview document once. It goes at the
 * end of `<body>` — where the scaffolds used to place it — so load order is
 * unchanged for the app's own scripts; a document without a body gets it
 * before `</html>`, and a fragment gets it appended.
 *
 * @param {string} html
 * @param {string} projectId
 */
export function injectPreviewInspector(html, projectId) {
  if (!html || !projectId) return html;
  if (html.includes('data-codebase-inspector')) return html;
  const script = buildPreviewInspectorScript(projectId);
  const bodyClose = html.search(/<\/body\s*>/i);
  if (bodyClose !== -1) return html.slice(0, bodyClose) + script + html.slice(bodyClose);
  const htmlClose = html.search(/<\/html\s*>/i);
  if (htmlClose !== -1) return html.slice(0, htmlClose) + script + html.slice(htmlClose);
  return html + script;
}

/** @param {string} filePath project-relative request path */
export function isPreviewInspectorRequest(filePath) {
  return String(filePath || '').replace(/^\/+/, '') === PREVIEW_INSPECTOR_PATH;
}

/**
 * Answer the inspector request. Cacheable for a day: the URL carries the
 * content hash, so a redeploy with a new inspector changes the URL instead.
 * @param {import('express').Response} res
 */
export function sendPreviewInspector(res) {
  const { source, version } = previewInspectorAsset();
  res.status(200);
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('ETag', `"${version}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.send(source);
}
