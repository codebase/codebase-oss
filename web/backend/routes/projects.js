/**
 * Project Routes
 *
 * GET  /project/files               - current project files
 * GET  /project/:projectId/files     - project files by ID
 * GET  /projects                     - list all projects
 * GET  /project/:projectId/index-location - find index.html
 * GET  /project/:projectId/read-file - read file content (for code preview)
 * PUT  /project/:projectId/write-file - write file content (for editor save)
 * GET  /preview/:projectId               - serve project root for preview
 * GET  /preview/:projectId/*             - serve project files for preview
 * GET  /project/:projectId/export    - export project as ZIP
 */
import { removeSymlinks, resolveCreatableInside, resolveExistingInside } from '../lib/projectFileAccess.js';
import { Router } from 'express';
import path from 'path';
import fs from 'fs/promises';
import { execSync, execFileSync } from 'child_process';
import archiver from 'archiver';
import { projectService } from '../services/projectService.js';
import {
  ensurePreviewRunning,
  getServerBasePath,
  getServerPort,
  stopServer,
  touchServer,
} from '../services/processManager.js';
import { requireSignInAfterFirstBuild } from '../middleware/requireSignInAfterFirstBuild.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireAuthOrSession, requireScope, ownsProject, getSessionExternalId } from './oauth.js';
import {
  hasPreviewAccess,
  isInternalPreviewRequest,
  isOpenPreview,
  mintPreviewToken,
  previewDomain,
  previewForbiddenPage,
  previewOrigin,
  previewUrl,
  projectIdFromPreviewHost,
} from '../lib/previewAccess.js';
import { probePreviewServer, readinessProbePath } from '../lib/previewReadiness.js';
import { createLogger } from '../lib/logger.js';
import { env, flag, isProd } from '../lib/env.js';
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { generateGridImage, isGridImagesConfigured, GRID_VALID_SIZES } from '../lib/gridImages.js';
import {
  isCrawler, ogImagePath, hasOgImage, readOgMeta, generateOgPreview,
  titleFromProject, ogShellHtml,
} from '../services/ogPreview.js';
import { validate as validateBuild } from '../codex/buildValidator.js';
import { finalizePreviewStatePayload } from '../agent/previewStatePayload.js';
import { appendProjectSource } from '../services/projectExportService.js';
import {
  injectPreviewInspector,
  isPreviewInspectorRequest,
  sendPreviewInspector,
} from './preview/previewInspector.js';
import {
  getProxyTargetPath,
  hasProxyRequestBody,
  injectPreviewErrorCapture,
  injectPlaceholderScript,
  PREVIEW_CACHE_CONTROL,
  PREVIEW_PROJECT_COOKIE,
  sanitizePreviewRequestHeaders,
  sanitizePreviewResponseHeaders,
  previewAppRouteRedirectFromReferer,
  projectIdFromPreviewReferer,
  rewritePreviewHtmlAssetUrls,
  rewritePreviewDocumentAssetUrls,
  rewritePreviewLinkHeader,
  rewritePreviewLocationHeader,
  rewriteNextActionRedirectHeader,
  shouldInjectPreviewHtml,
  shouldRestartPreviewAfterProxyError,
  shouldRewritePreviewTextAsset,
  stripExternalFontReferences,
} from './preview/proxyHelpers.js';
import http from 'http';
import { appApiToken } from '../lib/appApiToken.js';
import { allowAnonProjectOwner } from '../middleware/projectOwnerAccess.js';
import {
  IMAGE_BILLING_MODEL, imageGenerationEstimate, preflightInference, releaseInferenceHold, settleImageGeneration,
} from '../services/inferenceBilling.js';

const router = Router();
const log = createLogger('ProjectRoutes');
const PROJECT_SESSION_LOOKUP_TIMEOUT_MS = 3_000;

/**
 * Best-effort auto-commit after a filesystem mutation.
 *
 * SECURITY: every argument — staged paths AND the commit message — reaches
 * git through execFileSync's argv, never a shell string. A previous version
 * interpolated the user-controlled file basename into a `git commit -m "..."`
 * shell command, so a filename like `pwn$(curl evil)` executed on the host
 * (authenticated RCE). argv form has no shell, so metacharacters in names
 * are inert. The path-traversal guard confines WHERE files land; this
 * confines what the commit step can DO with their names.
 *
 * @param {string} projectRoot  cwd for the git commands
 * @param {string} message      commit message (may contain any user text)
 * @param {string[]} [addArgs]  `git add` argv tail; defaults to ['-A']
 */
export function gitAutoCommit(projectRoot, message, addArgs = ['-A']) {
  const opts = { cwd: projectRoot, timeout: 10_000, stdio: 'ignore' };
  try {
    execFileSync('git', ['config', 'user.name', 'Codebase'], { ...opts, timeout: 5_000 });
    execFileSync('git', ['config', 'user.email', 'bot@codebase.design'], { ...opts, timeout: 5_000 });
    execFileSync('git', ['add', ...addArgs], opts);
    execFileSync('git', ['commit', '-m', message, '--allow-empty'], opts);
  } catch {
    // Git commit is best-effort — project may not have git initialized.
  }
}

// Get project files by query param (replaces legacy singleton endpoint)
router.get('/project/files', requireAuthOrSession, requireScope('projects'), async (req, res) => {
  try {
    const projectId = req.query.projectId;
    if (!projectId) {
      return res.json({ files: [], project: null });
    }
    const project = projectService.getProjectById(projectId);
    if (!project) {
      return res.json({ files: [], project: null });
    }
    // Ownership: don't leak another tenant's file list/metadata (M2). 404
    // (not 403) to avoid confirming the projectId exists.
    if (!project.userId || project.userId !== req.auth?.sub) {
      return res.status(404).json({ error: 'project not found' });
    }
    res.json({
      files: project.files || [],
      project: {
        id: project.id,
        name: project.name,
        path: project.fullName,
        type: project.metadata.type,
        status: project.metadata.status,
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get project files', message: error.message });
  }
});

// Get project files by projectId
router.get('/project/:projectId/files', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    if (!projectId) return res.status(400).json({ error: 'Project ID is required' });

    const files = await projectService.getProjectFiles(projectId);
    res.json({ files: files || [], success: true });
  } catch (error) {
    console.error('Error getting project files:', error);
    res.status(500).json({ error: 'Failed to get project files', message: error.message });
  }
});

// List the caller's projects. Auth required so we can scope to
// req.auth.sub — the previous unfiltered listing leaked every
// project on disk to anonymous callers.
router.get('/projects', requireAuthOrSession, requireScope('projects'), async (req, res) => {
  try {
    const projects = await projectService.listProjects(req.auth?.sub);
    res.json({ projects });
  } catch (error) {
    res.status(500).json({ error: 'Failed to list projects', message: error.message });
  }
});

// Get index.html location for a project
router.get('/project/:projectId/index-location', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await projectService.getProject(projectId);
    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }
    const runtimeProjectId = canonicalProjectId(project, projectId);
    let serverPort = getServerPort(runtimeProjectId);
    if (!serverPort) {
      const ensured = await ensurePreviewRunning({
        projectId: runtimeProjectId,
        projectDir: project.path,
        scaffoldId: project.scaffoldId || project.metadata?.scaffoldId,
      });
      if (ensured.ok && ensured.port) serverPort = ensured.port;
      else if (ensured.needed && ensured.previewMode === 'proxy') {
        return res.status(503).json({
          success: false,
          proxyMode: true,
          message: `Preview server unavailable: ${ensured.error || ensured.reason || 'restart failed'}`,
        });
      }
    }
    const indexInfo = await projectService.findIndexHtml(runtimeProjectId);

    if (serverPort) {
      touchServer(runtimeProjectId);
      // Proxy/dev-server projects should load the server root. Returning
      // index.html here sends Next/App Router previews to /index.html,
      // which can 404 even while the dev server itself is healthy.
      res.json({
        success: true,
        path: '',
        serverPort,
        proxyMode: true,
      });
    } else if (indexInfo) {
      res.json({ success: true, path: indexInfo.path });
    } else {
      res.json({ success: false, message: 'No index.html found' });
    }
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Look up session ID for a project (used by frontend to connect WS to the right session).
// Mirrored at /api/project/:projectId/session because the production nginx rule
// `location /api/` forwards with the prefix intact — a request to
// codebase.design/api/project/.../session reaches Express as /api/project/.../session,
// which without this mirror returns 404 and trips useWebSocket into minting a fresh
// random sessionId on every reconnect (chat history vanishes, WS storms).
router.get(['/project/:projectId/session', '/api/project/:projectId/session'], requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await projectService.findProjectByIdentifier(projectId, {
      timeoutMs: PROJECT_SESSION_LOOKUP_TIMEOUT_MS,
    });
    if (project?.sessionId) {
      return res.json({ success: true, sessionId: project.sessionId });
    }
    res.json({ success: false, message: 'No session found for project' });
  } catch (error) {
    if (error?.code === 'PROJECT_LOOKUP_TIMEOUT') {
      log.warn('Project session lookup timed out', {
        projectId: req.params.projectId,
        timeoutMs: PROJECT_SESSION_LOOKUP_TIMEOUT_MS,
      });
      return res.status(504).json({
        success: false,
        timeout: true,
        message: 'Session lookup timed out',
      });
    }
    res.status(500).json({ success: false, error: error.message });
  }
});

// Helper: proxy request to a running backend server
function proxyToServer(req, res, port) {
  const targetPath = getProxyTargetPath(req, getServerBasePath(req.params.projectId));
  const targetHeaders = sanitizePreviewRequestHeaders(req.headers, port);
  const proxyReq = http.request(
    { hostname: '127.0.0.1', port, path: targetPath, method: req.method, headers: targetHeaders },
    (proxyRes) => {
      if (proxyRes.statusCode >= 400) {
        log.warn('Preview proxy returned error', {
          projectId: req.params.projectId,
          port,
          targetPath,
          statusCode: proxyRes.statusCode,
        });
      }
      // Override cache headers to prevent stale assets between builds.
      // Dev servers (especially Next.js) send aggressive caching on _next/static/
      // which causes the preview iframe to serve old hashed filenames after rebuilds.
      const headers = sanitizePreviewResponseHeaders(proxyRes.headers);
      headers['cache-control'] = PREVIEW_CACHE_CONTROL;
      headers['pragma'] = 'no-cache';
      headers['expires'] = '0';
      delete headers['etag'];
      delete headers['content-length'];
      if (headers.location) {
        headers.location = rewritePreviewLocationHeader(headers.location, req.params.projectId, req);
      }
      if (headers['x-nextjs-redirect']) {
        headers['x-nextjs-redirect'] = rewritePreviewLocationHeader(
          headers['x-nextjs-redirect'],
          req.params.projectId,
          req,
        );
      }
      if (headers['x-action-redirect']) {
        headers['x-action-redirect'] = rewriteNextActionRedirectHeader(
          headers['x-action-redirect'],
          req.params.projectId,
          req,
        );
      }
      if (headers.link) {
        headers.link = rewritePreviewLinkHeader(headers.link, req.params.projectId);
      }

      const shouldInjectHtml = shouldInjectPreviewHtml(proxyRes.statusCode, headers);
      const shouldRewriteTextAsset = shouldRewritePreviewTextAsset(proxyRes.statusCode, headers);
      if (shouldInjectHtml || shouldRewriteTextAsset) {
        const chunks = [];
        proxyRes.on('data', (chunk) => chunks.push(chunk));
        proxyRes.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          const rewrittenText = shouldInjectHtml
            ? rewritePreviewDocumentAssetUrls(text, req.params.projectId)
            : rewritePreviewHtmlAssetUrls(
              stripExternalFontReferences(text),
              req.params.projectId,
            );
          res.writeHead(proxyRes.statusCode, headers);
          res.end(shouldInjectHtml
            ? injectPreviewInspector(injectPlaceholderScript(injectPreviewErrorCapture(
              rewrittenText,
              appApiToken(req.params.projectId),
              req.params.projectId,
            ), req.params.projectId), req.params.projectId)
            : rewrittenText);
        });
        return;
      }

      res.writeHead(proxyRes.statusCode, headers);
      proxyRes.pipe(res);
    },
  );
  proxyReq.on('error', (err) => {
    const shouldRestart = shouldRestartPreviewAfterProxyError(err);
    log.warn('Preview proxy connection failed', {
      projectId: req.params.projectId,
      port,
      error: err.message,
      shouldRestart,
    });
    if (shouldRestart) stopServer(req.params.projectId).catch(() => {});

    if (res.headersSent) {
      res.destroy(err);
      return;
    }

    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.setHeader('Retry-After', '3');
    if (wantsHtmlDocument(req)) {
      res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(previewStartingPage());
      return;
    }
    res.status(503).send('Preview restarting');
  });
  proxyReq.setTimeout(10_000, () => {
    const error = new Error('Preview server timeout');
    error.code = 'ETIMEDOUT';
    // Let the single error handler above choose the response. For document
    // requests it returns the auto-reloading startup page; sending a 504 here
    // races that fallback and leaks a Cloudflare error page during cold builds.
    proxyReq.destroy(error);
  });
  if (hasProxyRequestBody(req)) {
    const body = typeof req.body === 'string' || Buffer.isBuffer(req.body)
      ? req.body
      : JSON.stringify(req.body);
    proxyReq.setHeader('content-length', Buffer.byteLength(body));
    proxyReq.end(body);
  } else if (req.method !== 'GET' && req.method !== 'HEAD' && !req.readableEnded) {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
}

function canonicalProjectId(project, fallback) {
  return project?.id || project?.projectId || fallback;
}


async function callInternalProjectsMutation(name, args) {
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  const fn = mod?.internal?.projects?.[name];
  if (!fn) return false;
  await convexMutation(fn, args);
  return true;
}

async function proxyNextAssetFromPreviewReferer(req, res, next) {
  const projectId = projectIdFromPreviewReferer(req.get('referer'));
  if (!projectId) return next();

  // With per-project preview origins the platform origin serves no preview
  // bytes at all; only the loopback build validator still uses this path.
  if (previewDomain() && !isInternalPreviewRequest(req)) return next();

  const project = await projectService.getProject(projectId);
  if (!project) return next();
  const runtimeProjectId = canonicalProjectId(project, projectId);
  if (!(await legacyPreviewAllowed(req, project, runtimeProjectId))) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(403).type('html').send(previewForbiddenPage());
  }
  return proxyPreviewNextAssetForProject(req, res, { project, projectId: runtimeProjectId });
}

/** Proxy a Next absolute-root asset for an already-authorized preview. */
export async function proxyPreviewNextAssetForProject(req, res, { project, projectId: runtimeProjectId }) {
  let serverPort = getServerPort(runtimeProjectId);
  if (!serverPort) {
    const ensured = await ensurePreviewRunning({
      projectId: runtimeProjectId,
      projectDir: project.path,
      scaffoldId: project.scaffoldId || project.metadata?.scaffoldId,
    });
    if (ensured.ok && ensured.port) serverPort = ensured.port;
  }

  if (!serverPort) {
    return res.status(503).send('Preview server unavailable for Next.js asset');
  }

  touchServer(runtimeProjectId);
  req.params = { ...(req.params || {}), projectId: runtimeProjectId };
  // Preserve the actual prefix so this handler serves not just /_next/* but
  // also next/font's /__nextjs_font/* and the dev overlay's /__nextjs_* — all
  // of which are absolute-root URLs that would otherwise 404 against the main
  // site instead of the project's dev server.
  req.params.filePath = req.path.replace(/^\/+/, '');
  return proxyToServer(req, res, serverPort);
}

function redirectPreviewAppRouteFromReferer(req, res, next) {
  if (previewDomain() && !isInternalPreviewRequest(req)) return next();
  const location = previewAppRouteRedirectFromReferer(req);
  if (!location) return next();
  res.redirect(req.method === 'GET' || req.method === 'HEAD' ? 302 : 307, location);
}

function rememberPreviewProject(res, projectId) {
  if (!projectId) return;
  const cookie = [
    `${PREVIEW_PROJECT_COOKIE}=${encodeURIComponent(projectId)}`,
    'Path=/',
    'Max-Age=3600',
    'SameSite=Lax',
  ];
  res.append('Set-Cookie', cookie.join('; '));
}

// Lightweight "preview is starting" page. A cold Docker+Next preview can take
// ~30-60s to first-compile; rather than block the request (which trips nginx/CF
// proxy timeouts → a broken 500/blank), we return this immediately and let it
// poll. The container keeps starting in the background (ensurePreviewRunning is
// in-flight-deduped), so a reload swaps to the real app the moment it's ready.
function previewStartingPage() {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Starting preview…</title>
<style>html,body{height:100%;margin:0;font-family:system-ui,-apple-system,Segoe UI,sans-serif;background:#0b0b0f;color:#e7e7ea}
.wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;text-align:center;padding:24px}
.spin{width:34px;height:34px;border-radius:50%;border:3px solid #25252f;border-top-color:#6aa3ff;animation:s 1s linear infinite}
@keyframes s{to{transform:rotate(360deg)}}.msg{font-size:15px;color:#c7c7cf}.sub{font-size:13px;color:#6f6f7a;max-width:340px}</style></head>
<body><div class="wrap"><div class="spin"></div><div class="msg">Spinning up your preview…</div>
<div class="sub" id="sub">First load compiles the app — this can take 30–60 seconds.</div></div>
<script>var t=Date.now();setTimeout(function(){location.reload()},3000);
setInterval(function(){if((Date.now()-t)/1000>75){document.getElementById('sub').textContent='Still working — if this persists, the build may need another try.';}},1000);</script>
</body></html>`;
}

function wantsHtmlDocument(req) {
  // Top-level iframe navigation (root or an SPA route) vs. an asset fetch.
  if (!req.params.filePath) return true;
  return String(req.headers.accept || '').includes('text/html');
}

/**
 * Who may load a preview on the legacy same-origin path: the loopback build
 * validator, anyone for a public/unlisted/anonymous project, and otherwise
 * only the owner's own platform session.
 */
async function legacyPreviewAllowed(req, project, projectId) {
  if (isInternalPreviewRequest(req)) return true;
  if (await isOpenPreview(project, projectId)) return true;
  const viewer = await getSessionExternalId(req).catch(() => null);
  return Boolean(viewer && project.userId && viewer === project.userId);
}

/**
 * Gate for preview WebSocket upgrades (Next HMR). On a preview origin the
 * socket must target that origin's own project and carry its access cookie;
 * on the platform origin only the legacy rules apply, and once preview
 * origins exist only loopback callers may upgrade there.
 */
export async function authorizePreviewUpgrade(req, pathProjectId) {
  const hostProjectId = projectIdFromPreviewHost(req.headers.host);
  const project = await projectService.getProject(hostProjectId || pathProjectId);
  if (!project) return false;
  const runtimeProjectId = canonicalProjectId(project, pathProjectId);
  if (hostProjectId) {
    return runtimeProjectId === hostProjectId
      && pathProjectId === hostProjectId
      && hasPreviewAccess(req, project, runtimeProjectId);
  }
  if (previewDomain() && !isInternalPreviewRequest(req)) return false;
  return legacyPreviewAllowed(req, project, runtimeProjectId);
}

/** Returns true when the legacy request may be served; otherwise responds. */
async function authorizeLegacyPreview(req, res, project, projectId) {
  if (isInternalPreviewRequest(req)) return true;
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (previewDomain()) {
    // Generated code must never execute on the platform origin, where it
    // could use the viewer's cookies against platform endpoints. Send the
    // browser to the project's own origin, which enforces its own access.
    const parsed = new URL(req.originalUrl || req.url || '/', 'http://platform.invalid');
    const rest = parsed.pathname.match(/^(?:\/api)?\/preview\/[^/]+(\/.*)?$/)?.[1] || '/';
    const target = previewUrl(projectId, { path: `${rest}${parsed.search}` });
    if (target && (req.method === 'GET' || req.method === 'HEAD')) {
      res.redirect(302, target);
      return false;
    }
    res.status(404).type('text/plain').send('Preview not found');
    return false;
  }
  if (await legacyPreviewAllowed(req, project, projectId)) return true;
  res.status(403).type('html').send(previewForbiddenPage());
  return false;
}

const serveProjectFile = async (req, res) => {
  let project;
  let runtimeProjectId;
  try {
    const projectId = req.params.projectId;
    project = await projectService.getProject(projectId);
    if (!project) return res.status(404).send('Project not found');
    runtimeProjectId = canonicalProjectId(project, projectId);
    if (!(await authorizeLegacyPreview(req, res, project, runtimeProjectId))) return;
    rememberPreviewProject(res, runtimeProjectId);
  } catch (error) {
    return sendPreviewError(res, error);
  }
  return servePreviewForProject(req, res, {
    project,
    projectId: runtimeProjectId,
    filePath: req.params.filePath,
  });
};

function sendPreviewError(res, error) {
  console.error(`Error serving preview: ${error.message}`);
  res.status(500);
  res.setHeader('Content-Type', 'text/plain');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  res.send(`Preview error: ${error.message}`);
}

/**
 * Start (if needed) and proxy an already-authorized preview. Shared by the
 * legacy path and the per-project preview origin (routes/previewHost.js).
 */
export async function servePreviewForProject(req, res, { project, projectId: runtimeProjectId, filePath = '' }) {
  req.params = { ...(req.params || {}), projectId: runtimeProjectId, filePath };
  // The visual-editor bridge the served HTML loads: platform-owned, answered
  // here from the kit's single copy, never a file of the project.
  if (isPreviewInspectorRequest(filePath)) return sendPreviewInspector(res);
  try {
    let serverPort = getServerPort(runtimeProjectId);
    if (!serverPort) {
      // Kick the (idempotent, in-flight-deduped) start but don't block the
      // request for the full cold-compile — race it against a short window.
      const ensuredOrTimeout = await Promise.race([
        ensurePreviewRunning({
          projectId: runtimeProjectId,
          projectDir: project.path,
          scaffoldId: project.scaffoldId || project.metadata?.scaffoldId,
        }).catch((e) => ({ ok: false, error: e.message })),
        new Promise((r) => setTimeout(() => r({ ok: false, starting: true }), 4000)),
      ]);

      if (ensuredOrTimeout.ok && ensuredOrTimeout.port) {
        serverPort = ensuredOrTimeout.port; // warm / fast — proxy the real app
      } else if (ensuredOrTimeout.starting || ensuredOrTimeout.error || ensuredOrTimeout.reason === 'restart-cap') {
        // Still compiling (or a transient restart hiccup) — show the polling
        // page for a document navigation; 503 quickly for asset fetches.
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        res.setHeader('Retry-After', '3');
        if (wantsHtmlDocument(req)) {
          res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(previewStartingPage());
        }
        return res.status(503).send('Preview starting');
      } else {
        // Hard failure (no preview command / missing project) — real error.
        res.status(503);
        res.setHeader('Content-Type', 'text/plain');
        res.setHeader('Cache-Control', 'no-store, max-age=0');
        return res.send(
          `Preview server unavailable: ${ensuredOrTimeout.error || ensuredOrTimeout.reason || 'restart failed'}`,
        );
      }
    }

    touchServer(runtimeProjectId);
    return proxyToServer(req, res, serverPort);
  } catch (error) {
    return sendPreviewError(res, error);
  }
}

// Short-lived proof that the caller may load this project's private preview.
// The workspace puts it on the iframe URL once (?pt=); the preview origin
// trades it for a cookie scoped to that origin alone.
router.post(
  ['/project/:projectId/preview-token', '/api/project/:projectId/preview-token'],
  allowAnonProjectOwner,
  requireScope('projects'),
  (req, res) => {
    const projectId = canonicalProjectId(req.project, req.params.projectId);
    let minted;
    try {
      minted = mintPreviewToken(projectId);
    } catch (error) {
      log.error('Preview token mint failed', { projectId, error: error.message });
      return res.status(503).json({ error: 'preview tokens unavailable' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      token: minted.token,
      expiresAt: minted.expiresAt,
      origin: previewOrigin(projectId),
    });
  },
);

// Whether the project's preview server answers, checked on loopback. A
// private preview on its own origin refuses a browser probe without its
// access cookie, so the workspace asks here (same access as the token mint)
// before it mounts the token-bearing iframe.
router.get(
  ['/project/:projectId/preview-readiness', '/api/project/:projectId/preview-readiness'],
  allowAnonProjectOwner,
  requireScope('projects'),
  async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const probePath = readinessProbePath(req.query.path);
    if (probePath === null) return res.status(400).json({ error: 'invalid path' });

    const project = req.project;
    const projectId = canonicalProjectId(project, req.params.projectId);
    const port = getServerPort(projectId);
    if (!port) {
      // Loading the preview used to start an idle server; keep that, without
      // holding the poll open for a cold compile (the start is deduped).
      ensurePreviewRunning({
        projectId,
        projectDir: project.path,
        scaffoldId: project.scaffoldId || project.metadata?.scaffoldId,
      }).catch((error) => log.warn('Preview start from readiness probe failed', { projectId, error: error.message }));
      return res.json({ ready: false, status: 'starting' });
    }

    const previewPath = `/preview/${projectId}/${probePath}`;
    const targetPath = getProxyTargetPath(
      { originalUrl: previewPath, url: previewPath, params: { filePath: probePath } },
      getServerBasePath(projectId),
    );
    const ready = await probePreviewServer({ port, targetPath });
    if (ready) touchServer(projectId);
    return res.json({ ready, status: ready ? 'ready' : 'starting' });
  },
);

// Read raw file content for code preview modal
router.get('/project/:projectId/read-file', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const filePath = req.query.path;
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'Missing ?path= query parameter' });
    }
    const content = await projectService.readProjectFile(projectId, filePath);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.send(content);
  } catch (error) {
    // Traversal attempts get 400 with a generic message so enumeration
    // against the filesystem doesn't distinguish "file exists outside root"
    // from "file doesn't exist anywhere". All other failures stay as 404.
    if (error.code === 'PATH_OUTSIDE_PROJECT') {
      return res.status(400).json({ error: 'Invalid file path' });
    }
    res.status(404).json({ error: error.message });
  }
});

// Re-run the preview validator against the current project files and sync
// Convex previewState. Used by the preview refresh button to clear stale
// false-negative failures after validator or preview-server improvements.
router.post('/project/:projectId/refresh-preview-state', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found' });

    const runtimeProjectId = canonicalProjectId(project, projectId);
    const buildId = `${runtimeProjectId}-refresh-${Date.now()}`;
    const validation = await validateBuild({
      projectId: runtimeProjectId,
      projectPath: project.path,
      scaffoldId: project.scaffoldId || project.metadata?.scaffoldId,
      projectType: project.metadata?.type || project.type,
      buildLog: '',
      buildExitCode: 0,
      proxyPort: getServerPort(runtimeProjectId),
    });
    const previewState = finalizePreviewStatePayload({
      validation,
      currentBuildId: buildId,
      now: Date.now(),
    });

    let convexSynced = false;
    try {
      await callInternalProjectsMutation('setLatestBuildId', {
        projectId: runtimeProjectId,
        buildId,
      });
      await callInternalProjectsMutation('setPreviewState', {
        projectId: runtimeProjectId,
        previewState,
      });
      convexSynced = true;
    } catch (err) {
      log.warn('Refresh previewState Convex sync failed', {
        projectId: runtimeProjectId,
        error: err?.message,
      });
    }

    res.json({ success: true, validation, previewState, convexSynced });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// Rename / update project display name
router.put('/project/:projectId/rename', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { name } = req.body || {};
    if (!name || typeof name !== 'string' || name.trim().length === 0) {
      return res.status(400).json({ error: 'Missing "name" in request body' });
    }

    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    // Update display name in metadata
    project.displayName = name.trim();
    project.name = name.trim();
    await projectService.saveProjectMetadata(project);

    // Update in-memory cache
    projectService.projectsMetadata.set(projectId, project);

    res.json({ success: true, name: project.displayName });
  } catch (error) {
    console.error('Error renaming project:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Write file content (for editor save)
router.put('/project/:projectId/write-file', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { path: filePath, content } = req.body || {};
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'Missing "path" in request body' });
    }
    if (typeof content !== 'string') {
      return res.status(400).json({ error: 'Missing "content" in request body' });
    }

    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    // Real-path containment: refuses symlink escapes and .git/ (whose config
    // would make the auto-commit below run commands on the host).
    const access = await resolveCreatableInside(project.path, filePath);
    if (access.error) return res.status(access.error.status).json({ error: access.error.message });
    const projectRoot = access.root;
    const resolved = access.target;

    // Ensure parent directory exists
    await fs.mkdir(path.dirname(resolved), { recursive: true });

    // Write the file
    await fs.writeFile(resolved, content, 'utf-8');
    const stat = await fs.stat(resolved);

    // Auto git commit (argv form — basenames never touch a shell)
    gitAutoCommit(projectRoot, `edit ${filePath.split('/').pop()}`, ['--', filePath]);

    // Invalidate index.html lookup cache so preview picks up the new file
    projectService.invalidateIndexCache(projectId);

    res.json({ success: true, size: stat.size });
  } catch (error) {
    console.error('Error writing file:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Create a new empty file
router.post('/project/:projectId/create-file', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { path: filePath } = req.body || {};
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'Missing "path" in request body' });
    }

    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const access = await resolveCreatableInside(project.path, filePath);
    if (access.error) return res.status(access.error.status).json({ error: access.error.message });
    const projectRoot = access.root;
    const resolved = access.target;

    // Check if file already exists
    try {
      await fs.access(resolved);
      return res.status(409).json({ error: 'File already exists' });
    } catch { /* File doesn't exist — good */ }

    await fs.mkdir(path.dirname(resolved), { recursive: true });
    await fs.writeFile(resolved, '', 'utf-8');

    gitAutoCommit(projectRoot, `create ${filePath.split('/').pop()}`, ['--', filePath]);

    // Invalidate index.html lookup cache
    projectService.invalidateIndexCache(projectId);

    res.json({ success: true, path: filePath });
  } catch (error) {
    console.error('Error creating file:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Create a new directory
router.post('/project/:projectId/create-directory', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { path: dirPath } = req.body || {};
    if (!dirPath || typeof dirPath !== 'string') {
      return res.status(400).json({ error: 'Missing "path" in request body' });
    }

    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const access = await resolveCreatableInside(project.path, dirPath);
    if (access.error) return res.status(access.error.status).json({ error: access.error.message });
    const resolved = access.target;

    await fs.mkdir(resolved, { recursive: true });
    res.json({ success: true, path: dirPath });
  } catch (error) {
    console.error('Error creating directory:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Delete a file or directory
router.delete('/project/:projectId/delete-file', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const filePath = req.query.path;
    if (!filePath || typeof filePath !== 'string') {
      return res.status(400).json({ error: 'Missing ?path= query parameter' });
    }

    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const access = await resolveExistingInside(project.path, filePath);
    if (access.error) return res.status(access.error.status).json({ error: access.error.message });
    const projectRoot = access.root;
    // Delete the link itself, never what a link points at.
    const resolved = access.target;

    const stat = await fs.lstat(resolved);
    if (stat.isDirectory()) {
      await fs.rm(resolved, { recursive: true, force: true });
    } else {
      await fs.unlink(resolved);
    }

    gitAutoCommit(projectRoot, `delete ${filePath.split('/').pop()}`);

    res.json({ success: true });
  } catch (error) {
    console.error('Error deleting file:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// Rename / move a file or directory
router.put('/project/:projectId/rename-file', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { oldPath, newPath } = req.body || {};
    if (!oldPath || !newPath || typeof oldPath !== 'string' || typeof newPath !== 'string') {
      return res.status(400).json({ error: 'Missing "oldPath" and/or "newPath" in request body' });
    }

    const project = await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const from = await resolveExistingInside(project.path, oldPath);
    if (from.error) return res.status(from.error.status).json({ error: from.error.message });
    const to = await resolveCreatableInside(project.path, newPath);
    if (to.error) return res.status(to.error.status).json({ error: to.error.message });
    const projectRoot = from.root;
    const resolvedOld = from.target;
    const resolvedNew = to.target;

    // Ensure new parent directory exists
    await fs.mkdir(path.dirname(resolvedNew), { recursive: true });
    await fs.rename(resolvedOld, resolvedNew);

    gitAutoCommit(projectRoot, `rename ${oldPath.split('/').pop()} → ${newPath.split('/').pop()}`);

    res.json({ success: true, path: newPath });
  } catch (error) {
    console.error('Error renaming file:', error.message);
    res.status(500).json({ error: error.message });
  }
});

// User-initiated image generation for placeholder <img> tags in the preview.
// The agent emits markup like:
//   <img data-codebase-placeholder-path="assets/hero.webp"
//        data-codebase-placeholder-prompt="..."
//        data-codebase-placeholder-width="1216" data-codebase-placeholder-height="832" />
// The preview script surfaces a "+" card; on click, the frontend POSTs here
// with the editable prompt. We generate the image via the AI Power Grid
// (lib/gridImages.js — OpenAI-compatible endpoint, Krea 2 Turbo) and write it
// to the project's assets/ so the next iframe reload renders the real image
// in place of the placeholder card. Mirrors the tool-handler version but
// keyed on user intent instead of agent intent.
const AIPG_VALID_SIZES = GRID_VALID_SIZES;

// Tight bucket — each call spends the server's paid AIPG image quota (and is
// charged credits), so cap it like deploys.
const generateImageLimiter = rateLimit({
  family: 'image-gen',
  limits: {
    anon:    { capacity: 3,  refillPerSec: 3 / 60 },
    free:    { capacity: 8,  refillPerSec: 8 / 60 },
    starter: { capacity: 20, refillPerSec: 20 / 60 },
    builder: { capacity: 40, refillPerSec: 40 / 60 },
    pro:     { capacity: -1, refillPerSec: -1 },
  },
});

router.post('/project/:projectId/generate-image', allowAnonProjectOwner, requireScope('projects'), generateImageLimiter, async (req, res) => {
  try {
    const { projectId } = req.params;
    const { prompt, path: imgPath, width = 1216, height = 832 } = req.body || {};

    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ success: false, error: 'prompt is required' });
    }
    if (!imgPath || typeof imgPath !== 'string') {
      return res.status(400).json({ success: false, error: 'path is required' });
    }
    const sizeKey = `${width}x${height}`;
    if (!AIPG_VALID_SIZES.has(sizeKey)) {
      return res.status(400).json({ success: false, error: `Invalid dimensions ${sizeKey}. Valid: ${[...AIPG_VALID_SIZES].join(', ')}` });
    }

    if (!isGridImagesConfigured()) {
      return res.status(503).json({ success: false, error: 'Image generation not configured on the server (GRID_API_KEY).' });
    }

    const project = req.project || await projectService.getProject(projectId);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found' });

    const cleanPath = imgPath.replace(/^\/+/, '');
    // Only image files, and only inside the project's real tree: this writes
    // generated bytes, so it must never land on package.json, .git/ or a link.
    if (!/\.(webp|png|jpe?g)$/i.test(cleanPath)) {
      return res.status(400).json({ success: false, error: 'path must end in .webp, .png, .jpg or .jpeg' });
    }
    const access = await resolveCreatableInside(project.path, cleanPath);
    if (access.error) return res.status(access.error.status).json({ success: false, error: access.error.message });
    const outputPath = access.target;

    // Each image spends paid quota and is charged a flat credit price. An
    // anonymous project has no account to charge, so it needs a sign-in.
    const userId = req.auth?.sub;
    if (!userId || req.auth?.client_id === 'anon') {
      return res.status(401).json({ success: false, error: 'sign_in_required', message: 'Sign in to generate images.' });
    }
    const { refusal, reservation } = await preflightInference({
      userId, model: IMAGE_BILLING_MODEL, estimate: imageGenerationEstimate(),
    });
    if (refusal) return res.status(refusal.status).json({ success: false, ...refusal.body });

    const startTime = Date.now();
    let generated;
    try {
      generated = await generateGridImage({ prompt, width, height });
    } catch (err) {
      releaseInferenceHold(reservation);
      if (err.code === 'RATE_LIMITED') {
        return res.status(429).json({ success: false, error: err.message });
      }
      return res.status(502).json({ success: false, error: err.message });
    }
    await settleImageGeneration({
      reservation, userId, sessionId: `image:${canonicalProjectId(project, projectId)}`, model: generated.model,
    }).catch((err) => log.warn('Image generation charge failed', { projectId, error: err.message }));

    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, generated.buffer);

    return res.json({
      success: true,
      path: cleanPath,
      bytes: generated.buffer.length,
      width, height,
      model: generated.model,
      elapsedMs: Date.now() - startTime,
    });
  } catch (err) {
    console.error('[generate-image] failed:', err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Preview routes — proxy Next.js absolute-root assets to the referring
// project's dev server (they escape the /preview/:id/ prefix): build output
// (/_next/*), next/font woff2 (/__nextjs_font/*), and the dev error overlay.
router.get('/_next/*', proxyNextAssetFromPreviewReferer);
router.get('/__nextjs_font/*', proxyNextAssetFromPreviewReferer);
router.all('/__nextjs_original-stack-frames', proxyNextAssetFromPreviewReferer);
router.use(redirectPreviewAppRouteFromReferer);

// ── Dynamic Open Graph for shared preview links ──
// Served from the on-disk cache so social crawlers get a rich unfurl even after
// the project's `next dev` server has idle-stopped — these never touch it.
// Registered BEFORE the catch-all /preview/:projectId/* proxy.
function absoluteBase(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
}

router.get('/preview/:projectId/og.png', async (req, res) => {
  const { projectId } = req.params;
  try {
    const project = await projectService.getProject(projectId);
    const projectDir = project?.path;
    // Crawlers are anonymous: only open previews get an unfurl, and a private
    // project must never be captured on a stranger's request.
    if (projectDir && await isOpenPreview(project, canonicalProjectId(project, projectId))) {
      if (!(await hasOgImage(projectDir))) {
        // Older project with no cache yet — try one live capture.
        await generateOgPreview(projectId, projectDir).catch(() => {});
      }
      if (await hasOgImage(projectDir)) {
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=300');
        return res.sendFile(ogImagePath(projectDir));
      }
    }
  } catch (err) {
    log.warn('og.png serve failed', { projectId, error: err.message });
  }
  return res.redirect(302, '/og-image.png'); // platform default social image
});

async function maybeServeOgShell(req, res, projectId) {
  if (!isCrawler(req.get('user-agent'))) return false;
  try {
    const project = await projectService.getProject(projectId);
    if (!project || !(await isOpenPreview(project, canonicalProjectId(project, projectId)))) return false;
    const projectDir = project?.path;
    const cached = projectDir ? await readOgMeta(projectDir) : null;
    const base = absoluteBase(req);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(ogShellHtml({
      title: cached?.title || titleFromProject(project),
      description: cached?.description || 'An app built with Codebase — describe it, watch it build, own the code.',
      imageUrl: `${base}/preview/${encodeURIComponent(projectId)}/og.png`,
      canonicalUrl: `${base}/preview/${encodeURIComponent(projectId)}/`,
    }));
    return true;
  } catch (err) {
    log.warn('og shell serve failed', { projectId, error: err.message });
    return false;
  }
}

router.all('/preview/:projectId', async (req, res) => {
  if (await maybeServeOgShell(req, res, req.params.projectId)) return;
  req.params.filePath = '';
  return serveProjectFile(req, res);
});

router.all('/preview/:projectId/*', async (req, res) => {
  const filePath = req.params[0] || '';
  // Crawlers only need the root unfurl — serve the OG shell for the index path.
  if ((filePath === '' || filePath === 'index.html') && await maybeServeOgShell(req, res, req.params.projectId)) return;
  req.params.filePath = filePath;
  return serveProjectFile(req, res);
});

/** Run middlewares in order, so a whole chain can sit behind one condition. */
function chain(...middlewares) {
  return (req, res, next) => {
    let i = 0;
    const step = (err) => {
      if (err) return next(err);
      const mw = middlewares[i++];
      if (!mw) return next();
      return mw(req, res, step);
    };
    return step();
  };
}

const exportOwnerChain = chain(
  requireAuthOrSession,
  requireScope('projects'),
  ownsProject(),
  requireSignInAfterFirstBuild({ action: 'download' }),
);

/**
 * Auth for the export route.
 *
 * ALLOW_ANONYMOUS_EXPORT exists so scaffold work can inspect what the model
 * actually produced on a dev deployment, where every tester is anonymous. It
 * was unreachable: the exemption sat third in the chain, behind
 * requireAuthOrSession (401s an anonymous caller for want of a token) and
 * ownsProject (404s one for want of a matching userId). It could never fire
 * for the only case it was written for.
 *
 * The bypass runs first now, and only when ALL of these hold:
 *   - the deployment is not production,
 *   - ALLOW_ANONYMOUS_EXPORT is on,
 *   - and the project is itself anonymously owned.
 *
 * So a signed-in user's project on dev still needs that user's session, and
 * production is untouched no matter what the env says. Anonymous projects are
 * addressed by unguessable id and were created without an account in the first
 * place — there is no account boundary left to protect.
 *
 * Not `allowAnonProjectOwner` above: that one waves anonymous projects through
 * in every environment, which is right for serving a preview and wrong for
 * handing out the source. Export stays behind both the environment check and
 * the flag.
 */
function isAnonymousOwner(userId) {
  return !userId || userId === 'anonymous' || String(userId).startsWith('anon_');
}

async function exportAuth(req, res, next) {
  if (!isProd && flag('ALLOW_ANONYMOUS_EXPORT')) {
    const project = await projectService.getProject(req.params.projectId).catch(() => null);
    if (project && isAnonymousOwner(project.userId)) {
      req.project = project;
      return next();
    }
  }
  return exportOwnerChain(req, res, next);
}

// Export project as ZIP — anon callers lose this after their free build.
router.get('/project/:projectId/export', exportAuth, async (req, res) => {
  try {
    const { projectId } = req.params;
    const project = await projectService.getProject(projectId);
    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found' });
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${project.fullName}.zip"`);

    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', (err) => {
      console.error('Archive error:', err);
      res.status(500).json({ success: false, error: err.message });
    });

    archive.pipe(res);
    await appendProjectSource(archive, project.path);

    await archive.finalize();
  } catch (error) {
    console.error('Export error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── Git endpoints ────────────────────────────────────────────────────

const SAFE_HASH = /^[a-f0-9]{4,40}$/;
const GIT_EXCLUDES = '":(exclude).codebase-metadata.json" ":(exclude)AGENTS.md" ":(exclude)plan.md" ":(exclude).phrase"';

// Get commit history
router.get('/project/:projectId/git/log', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ success: false, message: 'Project not found' });

    const raw = execSync(
      'git log --pretty=format:\'%h|||%s|||%ci\' 2>/dev/null || echo ""',
      { cwd: project.path, encoding: 'utf-8', timeout: 10_000 },
    ).trim();

    if (!raw) return res.json({ success: true, commits: [] });

    const commits = raw.split('\n').filter(Boolean).map(line => {
      const [hash, message, date] = line.split('|||');
      return { hash, message, date };
    });

    res.json({ success: true, commits });
  } catch (error) {
    console.error('Git log error:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Get diff for a specific commit
router.get('/project/:projectId/git/diff/:commitHash', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { commitHash } = req.params;
    if (!SAFE_HASH.test(commitHash)) return res.status(400).json({ success: false, message: 'Invalid commit hash' });

    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ success: false, message: 'Project not found' });

    const diff = execSync(
      `git diff ${commitHash}~1 ${commitHash} -- . ${GIT_EXCLUDES} 2>/dev/null || git show ${commitHash} --stat 2>/dev/null || echo "No diff available"`,
      { cwd: project.path, encoding: 'utf-8', timeout: 10_000 },
    ).trim();

    res.json({ success: true, diff: diff.slice(0, 50_000) });
  } catch (error) {
    console.error('Git diff error:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// Revert to a specific commit
router.post('/project/:projectId/git/revert/:commitHash', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const { commitHash } = req.params;
    if (!SAFE_HASH.test(commitHash)) return res.status(400).json({ success: false, message: 'Invalid commit hash' });

    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ success: false, message: 'Project not found' });

    // Defense-in-depth: SAFE_HASH already gates the inbound hash, but run
    // the mutating commands via execFileSync(argv) so a future loosening
    // of the regex can't be weaponised into shell injection. The diff
    // read endpoint below keeps its shell-piped fallback chain (||) —
    // it's a pure read and doesn't need a refactor.
    const gitOpts = { cwd: project.path, timeout: 10_000, stdio: 'ignore' };
    execFileSync('git', ['checkout', commitHash, '--', '.'], gitOpts);
    execFileSync('git', ['config', 'user.name', 'Codebase'], { ...gitOpts, timeout: 5_000 });
    execFileSync('git', ['config', 'user.email', 'bot@codebase.design'], { ...gitOpts, timeout: 5_000 });
    execFileSync('git', ['add', '-A'], gitOpts);
    execFileSync('git', ['commit', '-m', `revert to ${commitHash}`, '--allow-empty'], gitOpts);

    // Refresh file list from disk
    const files = await projectService.getProjectFiles(req.params.projectId);
    res.json({ success: true, files: files || [] });
  } catch (error) {
    console.error('Git revert error:', error.message);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ─── Q-21: Branch-per-chat API ────────────────────────────────────
import * as gitService from '../services/gitService.js';

// List branches for a project
router.get('/project/:projectId/branches', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const branches = await gitService.listBranches(project.path);
    const current = await gitService.currentBranch(project.path);
    for (const b of branches) b.isActive = b.name === current;

    res.json({ branches, current });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Diff between two branches
router.get('/project/:projectId/diff', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const from = req.query.from || 'main';
    const to = req.query.to || 'HEAD';
    const diff = await gitService.diffBranches(project.path, from, to);
    res.json(diff);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Switch active branch
router.post('/project/:projectId/checkout', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const { branch } = req.body || {};
    if (!branch) return res.status(400).json({ error: 'branch is required' });

    const result = await gitService.switchBranch(project.path, branch);
    if (!result.ok) return res.status(400).json({ error: result.error });

    res.json({ switched: true, branch });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Commit log for a branch
router.get('/project/:projectId/log', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const branch = req.query.branch || undefined;
    const limit = Math.min(100, parseInt(req.query.limit) || 20);
    const commits = await gitService.commitLog(project.path, branch, limit);
    res.json({ commits });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Merge a branch into the current one
router.post('/project/:projectId/merge', requireAuthOrSession, requireScope('projects'), ownsProject(), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.projectId);
    if (!project) return res.status(404).json({ error: 'Project not found' });

    const { source } = req.body || {};
    if (!source) return res.status(400).json({ error: 'source branch is required' });

    const result = await gitService.mergeBranch(project.path, source);
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ─── POST /project/import-github ──────────────────────────────────────────
// Public-repo-only GitHub clone → new Codebase project. Auth required;
// the cloned tree becomes the user's project so we want the verified
// session identity on the row. Mirrored at /api/project/import-github
// because nginx variations don't strip /api/ uniformly (same pattern as
// the session-lookup mirror above).
//
// Validation:
//   - URL must match https://github.com/<owner>/<repo>(.git)? — no other
//     hosts, no shell metacharacters reach git via execFile arg array.
//   - Owner and repo are themselves validated against GitHub's character set
//     so a crafted URL can't smuggle flags or paths.
//   - Clone is --depth 1 to keep the working set small and skip stale history.
//
// On success returns { success, projectId, projectUuid } and the frontend
// redirects to /workspace/<projectUuid>.
// The same bucket on every plan, pro included: the cost does not scale with plan.
const IMPORT_GITHUB_LIMITS = Object.fromEntries(
  ['anon', 'free', 'starter', 'builder', 'pro'].map((tier) => [tier, { capacity: 10, refillPerSec: 10 / 60 }]),
);
const GITHUB_URL_RE = /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/;
router.post(
  ['/project/import-github', '/api/project/import-github'],
  requireAuthOrSession,
  requireScope('projects'),
  rateLimit({ family: 'import-github', limits: IMPORT_GITHUB_LIMITS }),
  async (req, res) => {
    const userId = req.auth?.sub;
    if (!userId) return res.status(401).json({ success: false, error: 'unauthenticated' });
    const { repoUrl } = req.body || {};
    if (typeof repoUrl !== 'string' || !repoUrl.trim()) {
      return res.status(400).json({ success: false, error: 'repoUrl is required' });
    }
    const match = GITHUB_URL_RE.exec(repoUrl.trim());
    if (!match) {
      return res.status(400).json({ success: false, error: 'Only public github.com/<owner>/<repo> URLs are supported in v1' });
    }
    const owner = match[1];
    const repo = match[2].replace(/\.git$/, '');
    const cleanUrl = `https://github.com/${owner}/${repo}.git`;

    try {
      const prompt = `Imported from github.com/${owner}/${repo}`;
      const sessionId = `gh-import-${owner}-${repo}-${Date.now()}`;
      const project = await projectService.createProject(prompt, sessionId, userId);

      // createProject already mkdir'd projectPath. git clone refuses to clone
      // into a non-empty dir, so clone into a sibling temp and move the
      // contents (including .git) over.
      const tmpClonePath = `${project.path}.gh-import.${Date.now()}`;
      try {
        // core.symlinks=false checks links out as plain files: an imported repo
        // must not be able to point project paths at host files.
        execFileSync('git', ['-c', 'core.symlinks=false', 'clone', '--depth', '1', '--', cleanUrl, tmpClonePath], {
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 60_000,
        });
      } catch (cloneErr) {
        // Clean up any partial clone dir; surface a friendly error to the user.
        try { await fs.rm(tmpClonePath, { recursive: true, force: true }); } catch { /* ignore */ }
        log.warn('GitHub import clone failed', { repoUrl: cleanUrl, error: cloneErr.message });
        const stderr = (cloneErr.stderr || '').toString();
        const looksMissing = /not found|repository not found|404/i.test(stderr);
        return res.status(looksMissing ? 404 : 502).json({
          success: false,
          error: looksMissing
            ? 'That repo is private or does not exist — v1 supports public repos only.'
            : 'git clone failed. Confirm the URL is a public repo and try again.',
        });
      }

      // Belt and braces: strip any symlink that still made it into the tree.
      const strippedLinks = await removeSymlinks(tmpClonePath);
      if (strippedLinks > 0) log.warn('GitHub import removed symlinks', { repoUrl: cleanUrl, count: strippedLinks });

      // Move clone contents into the project dir. Keep .git so the user's
      // commit history stays visible.
      const entries = await fs.readdir(tmpClonePath);
      for (const entry of entries) {
        await fs.rename(path.join(tmpClonePath, entry), path.join(project.path, entry));
      }
      await fs.rm(tmpClonePath, { recursive: true, force: true });

      log.info('GitHub import succeeded', {
        repoUrl: cleanUrl,
        projectId: project.id,
        userId,
      });
      return res.json({
        success: true,
        projectId: project.id,
        projectUuid: project.uuid,
      });
    } catch (err) {
      log.error('GitHub import failed', { repoUrl: cleanUrl, error: err.message });
      return res.status(500).json({ success: false, error: 'Internal error during import' });
    }
  },
);


// ─── Convex-backed project metadata ops (code-73zu) ─────────────────
// The Convex row is the source of truth for rename/move/template/git-repo/
// delete, so these gate on it directly rather than the on-disk metadata.

async function getConvexProjectRow(projectId) {
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  const fn = mod?.api?.projects?.get;
  if (!fn) return null;
  return await convexQuery(fn, { projectId }).catch(() => null);
}

/**
 * Ownership gate for Convex-backed project metadata ops (code-73zu).
 * The Convex row is the source of truth for these operations, so check
 * it directly instead of the on-disk metadata `ownsProject()` reads —
 * forked or migrated projects may have no directory on this host.
 */
function ownsConvexProject() {
  return async function ownsConvexProjectMw(req, res, next) {
    const projectId = req.params.projectId;
    if (!projectId) return res.status(400).json({ error: 'projectId required' });
    const row = await getConvexProjectRow(projectId);
    if (!row) return res.status(404).json({ error: 'project not found' });
    // Fail closed on a falsy userId — an unowned project row must not be
    // mutable/readable by any authenticated caller.
    if (!row.userId || row.userId !== req.auth?.sub) {
      return res.status(404).json({ error: 'project not found' });
    }
    req.convexProject = row;
    next();
  };
}

router.put('/project/:projectId/meta/rename', requireAuthOrSession, requireScope('projects'), ownsConvexProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!name) return res.status(400).json({ error: 'Missing "name" in request body' });

    await callInternalProjectsMutation('rename', { projectId, name, userId: req.auth.sub });

    // Best-effort: keep on-disk metadata in step when the project lives here.
    try {
      const diskProject = await projectService.getProject(projectId);
      if (diskProject) {
        diskProject.displayName = name;
        diskProject.name = name;
        await projectService.saveProjectMetadata(diskProject);
        projectService.projectsMetadata.set(projectId, diskProject);
      }
    } catch { /* convex row is authoritative */ }

    res.json({ success: true, name });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/project/:projectId/meta/move', requireAuthOrSession, requireScope('projects'), ownsConvexProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const folderId = req.body?.folderId;
    if (folderId !== undefined && folderId !== null && typeof folderId !== 'string') {
      return res.status(400).json({ error: '"folderId" must be a string or null' });
    }
    await callInternalProjectsMutation('move', {
      projectId,
      folderId: folderId ?? undefined,
      userId: req.auth.sub,
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/project/:projectId/meta/template', requireAuthOrSession, requireScope('projects'), ownsConvexProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { isTemplate, templateDescription } = req.body || {};
    if (typeof isTemplate !== 'boolean') {
      return res.status(400).json({ error: '"isTemplate" must be a boolean' });
    }
    await callInternalProjectsMutation('setTemplate', {
      projectId,
      isTemplate,
      templateDescription: typeof templateDescription === 'string' && templateDescription.trim()
        ? templateDescription.trim()
        : undefined,
      userId: req.auth.sub,
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.put('/project/:projectId/meta/git-repo', requireAuthOrSession, requireScope('projects'), ownsConvexProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    const { gitRepoUrl, gitProvider, gitBranch } = req.body || {};
    for (const [key, val] of Object.entries({ gitRepoUrl, gitProvider, gitBranch })) {
      if (val !== undefined && typeof val !== 'string') {
        return res.status(400).json({ error: `"${key}" must be a string` });
      }
    }
    await callInternalProjectsMutation('updateGitRepo', {
      projectId,
      gitRepoUrl,
      gitProvider,
      gitBranch,
      userId: req.auth.sub,
    });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

router.delete('/project/:projectId/meta', requireAuthOrSession, requireScope('projects'), ownsConvexProject(), async (req, res) => {
  try {
    const { projectId } = req.params;
    await callInternalProjectsMutation('remove', { projectId, userId: req.auth.sub });
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

export default router;
