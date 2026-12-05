/**
 * Live previews on their own origin: https://p-<projectId>.<PREVIEW_DOMAIN>/.
 *
 * Mounted before the platform CORS, body-parser and rate-limit stack (like
 * published sites) and it never calls next() for a preview host, so no
 * platform route, header or cookie is reachable from generated code there.
 */
import { Router } from 'express';
import {
  PREVIEW_TOKEN_PARAM,
  hasPreviewAccess,
  previewForbiddenPage,
  previewSessionCookie,
  projectIdFromPreviewHost,
  stripPreviewToken,
  verifyPreviewToken,
} from '../lib/previewAccess.js';
import { createLogger } from '../lib/logger.js';

const router = Router();
const log = createLogger('PreviewHost');
const NEXT_ROOT_ASSET = /^\/(?:_next\/|__nextjs_font\/|__nextjs_original-stack-frames$)/;

function sendText(res, status, text) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).type('text/plain').send(text);
}

function decodePath(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

router.use(async (req, res, next) => {
  const projectId = projectIdFromPreviewHost(req.headers.host);
  if (!projectId) return next();

  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  try {
    const { projectService } = await import('../services/projectService.js');
    const project = await projectService.getProject(projectId);
    // One origin per project: the label must be the canonical id, never an
    // alias (uuid/session id) that would give one project two origins.
    if (!project || (project.id || project.projectId) !== projectId) {
      return sendText(res, 404, 'Preview not found');
    }

    const url = new URL(req.originalUrl || req.url || '/', 'http://preview.invalid');
    const isRead = req.method === 'GET' || req.method === 'HEAD';

    if (isRead && url.searchParams.has(PREVIEW_TOKEN_PARAM)) {
      if (verifyPreviewToken(projectId, url.searchParams.get(PREVIEW_TOKEN_PARAM))) {
        res.append('Set-Cookie', previewSessionCookie(projectId));
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      return res.redirect(302, stripPreviewToken(req.originalUrl || req.url));
    }

    if (!(await hasPreviewAccess(req, project, projectId))) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(403).type('html').send(previewForbiddenPage());
    }

    const pathname = url.pathname;
    if (pathname.startsWith('/app-api/')) {
      const { default: appApiProxy } = await import('./appApiProxy.js');
      return appApiProxy(req, res, () => sendText(res, 404, 'Not found'));
    }

    const projects = await import('./projects.js');
    const prefix = `/preview/${projectId}`;
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      const filePath = decodePath(pathname.slice(prefix.length + 1));
      if (filePath === null) return sendText(res, 400, 'Invalid preview path');
      return projects.servePreviewForProject(req, res, { project, projectId, filePath });
    }
    if (pathname === '/preview' || pathname.startsWith('/preview/')) {
      return sendText(res, 404, 'Preview not found');
    }
    if (NEXT_ROOT_ASSET.test(pathname)) {
      return projects.proxyPreviewNextAssetForProject(req, res, { project, projectId });
    }
    // An app route or asset that escaped the base path.
    return res.redirect(isRead ? 302 : 307, `${prefix}${pathname}${url.search}`);
  } catch (error) {
    log.warn('Preview host request failed', { projectId, error: error.message });
    if (res.headersSent) return res.end();
    return sendText(res, 502, 'Preview temporarily unavailable');
  }
});

export default router;
