/**
 * CLI Project endpoints — authenticated project access.
 * All data operations go through Convex.
 *
 * GET  /cli/projects          — list user's projects
 * GET  /cli/projects/:id/pull — download project as ZIP
 */
import { Router } from 'express';
import archiver from 'archiver';
import { requireAuth } from './oauth.js';
import { listObjects, getObject } from '../lib/storage.js';
import { convexQuery } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';
import { userDirName } from '../lib/projectPaths.js';

const router = Router();
const log = createLogger('CLIProjects');

/** Storage prefixes a user's synced projects may sit under: the safe folder name, then a legacy raw id. */
function storagePrefixes(userId) {
  return [...new Set([`${userDirName(userId)}/`, `${userId}/`])];
}

// Lazy-load Convex API
let _api = null;
async function getApi() {
  if (!_api) {
    try { _api = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).api; } catch { /* not generated yet */ }
  }
  return _api;
}

/**
 * GET /cli/projects — list projects for the authenticated user
 */
router.get('/cli/projects', requireAuth, async (req, res) => {
  const { sub: userId, scopes } = req.auth;

  if (!scopes.includes('projects')) {
    return res.status(403).json({ error: 'insufficient_scope' });
  }

  try {
    let dbProjects = [];

    const api = await getApi();
    if (api) {
      const projects = await convexQuery(api.gallery.listByUser, { userId });
      if (projects && projects.length > 0) {
        dbProjects = projects.map(p => ({
          id: p.projectId,
          user_id: p.userId,
          title: p.title,
          description: p.description,
          model: p.model || null,
          published_at: p.publishedAt ? new Date(p.publishedAt).toISOString() : null,
          created_at: p.publishedAt ? new Date(p.publishedAt).toISOString() : null,
        }));
      }
    }

    // Also check S3 for project directories
    const s3Projects = new Set();
    for (const s3Prefix of storagePrefixes(userId)) {
      const s3Keys = await listObjects(s3Prefix);
      for (const key of s3Keys) {
        const parts = key.slice(s3Prefix.length).split('/');
        if (parts.length > 1) s3Projects.add(parts[0]);
      }
    }

    res.json({
      projects: dbProjects,
      s3Projects: Array.from(s3Projects),
    });
  } catch (err) {
    log.error('List projects error', { userId, error: err.message });
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /cli/projects/:id/pull — download project as ZIP from S3
 */
router.get('/cli/projects/:id/pull', requireAuth, async (req, res) => {
  const { sub: userId, scopes } = req.auth;
  const projectId = req.params.id;

  if (!scopes.includes('projects')) {
    return res.status(403).json({ error: 'insufficient_scope' });
  }

  try {
    // Find the project in S3 — try userId prefix first
    let projectKeys = [];
    for (const prefix of storagePrefixes(userId)) {
      const allKeys = await listObjects(prefix);
      projectKeys = allKeys.filter((k) => k.slice(prefix.length).includes(projectId));
      if (projectKeys.length > 0) break;
    }

    if (projectKeys.length === 0) {
      return res.status(404).json({ error: 'Project not found in storage' });
    }

    // Determine the project directory prefix
    const firstKey = projectKeys[0];
    const projectDir = firstKey.split('/').slice(0, 2).join('/') + '/';

    log.info('Pulling project', { userId, projectId, files: projectKeys.length });

    // Stream as ZIP
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${projectId}.zip"`);

    const archive = archiver('zip', { zlib: { level: 6 } });
    archive.on('error', (err) => {
      log.error('Archive error', { error: err.message });
      if (!res.headersSent) res.status(500).json({ error: err.message });
    });
    archive.pipe(res);

    // Add each file from S3 to the ZIP
    for (const key of projectKeys) {
      const relativePath = key.replace(projectDir, '');
      // Skip system files and node_modules
      if (relativePath.startsWith('node_modules/') ||
          relativePath.startsWith('.git/') ||
          relativePath === '.codebase-metadata.json' ||
          relativePath === 'AGENTS.md' ||
          relativePath === 'CONVERSATION.md') {
        continue;
      }

      try {
        const content = await getObject(key);
        archive.append(content, { name: relativePath });
      } catch (err) {
        log.warn('Failed to read S3 object', { key, error: err.message });
      }
    }

    await archive.finalize();
    log.info('Project pulled', { userId, projectId, files: projectKeys.length });
  } catch (err) {
    log.error('Pull error', { userId, projectId, error: err.message });
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

/**
 * GET /cli/published — public discovery of published projects
 *
 * No auth required (community browsing). Supports filtering by author,
 * tag, and free-text query. Pagination via opaque cursor.
 *
 * Query params:
 *   - author=<userId>      exact match on publisher
 *   - tag=<tag>            tag must be in the project's tags array
 *   - q=<search>           substring match on title + description
 *   - limit=<1..100>       default 50, hard-capped at 100
 *   - cursor=<opaque>      from a prior response's nextCursor
 */
router.get('/cli/published', async (req, res) => {
  const { author, tag, q, limit, cursor } = req.query;
  const cappedLimit = Math.min(parseInt(limit, 10) || 50, 100);

  try {
    const api = await getApi();
    if (!api) return res.json({ projects: [], nextCursor: null });

    const result = await convexQuery(api.publishedProjects.listPublic, {
      author: typeof author === 'string' ? author : undefined,
      tag: typeof tag === 'string' ? tag : undefined,
      q: typeof q === 'string' ? q : undefined,
      limit: cappedLimit,
      cursor: typeof cursor === 'string' ? cursor : undefined,
    });

    res.json({
      projects: (result.projects || []).map((p) => ({
        handle: `${p.userId}/${p.projectId}`,
        id: p.projectId,
        title: p.title,
        description: p.description,
        author: p.userId,
        tags: p.tags,
        model: p.model ?? null,
        publishedAt: new Date(p.publishedAt).toISOString(),
      })),
      nextCursor: result.nextCursor,
    });
  } catch (err) {
    log.error('List published error', { error: err.message });
    res.status(500).json({ error: err.message });
  }
});

export default router;
