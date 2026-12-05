/**
 * Gallery Preview Routes — serves static files for published project previews.
 * JSON endpoints (list, get, publish, fork) are handled by tRPC.
 */
import { Router } from 'express';
import path from 'path';
import { findPublishedProject, readSnapshotFile } from '../services/galleryService.js';
import { injectPublishedAnalytics } from '../services/publishedAnalyticsSnippet.js';
import { galleryOrigin, previewDomain, projectIdFromGalleryHost } from '../lib/previewAccess.js';

const router = Router();

/**
 * Gallery snapshots are other users' generated code. With PREVIEW_DOMAIN set
 * they are served only from g-<projectId>.<PREVIEW_DOMAIN>, their own origin,
 * so a snapshot opened directly cannot reach codebase.design cookies (e.g.
 * fetch('/api/trpc-token')). Mounted before the platform CORS/cookie stack.
 */
export const galleryHostRoutes = Router();

galleryHostRoutes.use(async (req, res, next) => {
  const projectId = projectIdFromGalleryHost(req.headers.host);
  if (!projectId) return next();
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  const url = new URL(req.originalUrl || req.url || '/', 'http://gallery.invalid');
  if (req.method === 'POST' && url.pathname === '/api/published-analytics/pageview') {
    const { default: analytics } = await import('./publishedAnalytics.js');
    return analytics(req, res, () => res.status(404).end());
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).send('Method not allowed');
  const filePath = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '');
  return sendSnapshot(res, projectId, filePath, { rewriteBase: null });
});

// On the platform host, never run snapshot code: send it to its own origin.
function redirectToGalleryOrigin(req, res) {
  if (!previewDomain()) return false;
  const origin = galleryOrigin(req.params.id);
  if (!origin) {
    res.status(404).send('404 - Project is not published');
    return true;
  }
  const search = new URL(req.originalUrl || req.url || '/', 'http://platform.invalid').search;
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.redirect(301, `${origin}/${req.params[0] || ''}${search}`);
  return true;
}

async function serveGalleryPreview(req, res) {
  if (redirectToGalleryOrigin(req, res)) return;
  return sendSnapshot(res, req.params.id, req.params[0] || 'index.html', { rewriteBase: platformRewriteBase });
}

function platformRewriteBase(projectId) {
  const publicHost = process.env.PUBLIC_BACKEND_HOST || 'codebase.design';
  const isHttps = process.env.NODE_ENV === 'production' || publicHost !== 'localhost';
  const protocol = isHttps ? 'https' : 'http';
  const PORT = process.env.PORT || 3001;
  return process.env.NODE_ENV === 'production'
    ? `${protocol}://${publicHost}/api/gallery-preview/${projectId}/`
    : `${protocol}://${publicHost}:${PORT}/api/gallery-preview/${projectId}/`;
}

async function sendSnapshot(res, projectId, rawFilePath, { rewriteBase }) {
  try {
    const project = await findPublishedProject(projectId);
    if (!project) return res.status(404).send('404 - Project is not published');
    let filePath = rawFilePath || 'index.html';
    filePath = decodeURIComponent(filePath);
    // Block path traversal — reject any path containing ../ or absolute paths
    if (filePath.includes('..') || path.isAbsolute(filePath)) {
      return res.status(400).send('Invalid path');
    }

    const content = await readSnapshotFile(projectId, filePath);

    const ext = path.extname(filePath).toLowerCase();
    const contentTypes = {
      '.html': 'text/html',
      '.css': 'text/css',
      '.js': 'application/javascript',
      '.json': 'application/json',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.ico': 'image/x-icon',
      '.woff': 'font/woff',
      '.woff2': 'font/woff2',
      '.ttf': 'font/ttf',
    };

    res.setHeader('Content-Type', contentTypes[ext] || 'text/plain');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.setHeader('X-Frame-Options', 'ALLOWALL');
    res.setHeader('Cross-Origin-Embedder-Policy', 'unsafe-none');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    // Restrict preview HTML: allow inline styles/scripts (generated code
    // uses them heavily) but block external connections, form submissions,
    // and plugin content. This prevents a malicious published project from
    // exfiltrating data or loading remote payloads.
    if (ext === '.html') {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; form-action 'none'; object-src 'none'; base-uri 'self'",
      );
    }

    if (ext === '.html' && !rewriteBase) {
      // On its own origin the snapshot's relative URLs already resolve.
      return res.send(injectPublishedAnalytics(content.toString('utf8'), { projectId }));
    }

    if (ext === '.html') {
      const baseUrl = rewriteBase(projectId);

      const rewritten = content.toString('utf8')
        .replace(/href="([^"]*)"/g, (match, url) => {
          if (url.startsWith('http') || url.startsWith('//')) return match;
          return `href="${baseUrl}${url}"`;
        })
        .replace(/src="([^"]*)"/g, (match, url) => {
          if (url.startsWith('http') || url.startsWith('//')) return match;
          return `src="${baseUrl}${url}"`;
        });
      const html = injectPublishedAnalytics(rewritten, { projectId });
      return res.send(html);
    }

    res.send(content);
  } catch (err) {
    res.status(404).send(`404 - ${err.message}`);
  }
}

router.get(['/gallery-preview/:id/*', '/api/gallery-preview/:id/*'], serveGalleryPreview);

router.get(['/gallery-meta/:id', '/api/gallery-meta/:id'], async (req, res) => {
  try {
    const project = await findPublishedProject(req.params.id);
    if (!project) return res.status(404).json({ error: 'Not found' });
    res.json({ project });
  } catch (err) {
    res.status(500).json({ error: err.message || 'Failed to get gallery metadata' });
  }
});

export default router;
