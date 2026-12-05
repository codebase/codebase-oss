/**
 * CLI Assets endpoint — serves user-scoped skills/templates/prompts
 * to the codebase-cli's PlatformLoader.
 *
 *   GET /api/cli/assets   →   { skills, templates, prompts }
 *
 * Phase 1 (this file) returns prompts-only and empty skills/templates
 * arrays — see docs/plans/2026-05-10-codebase-cli-oauth-remainder.md
 * §A Option B. Skills and templates need new Convex tables before
 * they can be populated; the wire format is stable so when those land
 * the change is a single-line map.
 *
 * Supports ETag round-trip so the CLI's hourly poll responds with 304
 * when nothing changed.
 */
import { Router } from 'express';
import crypto from 'node:crypto';
import { requireAuth } from './oauth.js';
import { convexQuery } from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';

const router = Router();
const log = createLogger('CLIAssets');

let _api = null;
async function getApi() {
  if (!_api) {
    try { _api = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { /* not generated yet */ }
  }
  return _api;
}

router.get('/cli/assets', requireAuth, async (req, res) => {
  const { sub: userId, scopes } = req.auth;
  if (!scopes.includes('projects')) {
    return res.status(403).json({ error: 'insufficient_scope' });
  }

  try {
    const api = await getApi();
    const prompts = api
      ? await convexQuery(api.prompts.listByUser, { userId }).catch(() => [])
      : [];

    const body = {
      skills: [],
      templates: [],
      prompts: (prompts || []).map((p) => ({
        id: p._id,
        name: p.title,
        description: p.description ?? '',
        body: p.content,
        tags: p.tags ?? [],
      })),
    };

    const etag = `"${crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16)}"`;
    if (req.headers['if-none-match'] === etag) {
      return res.status(304).end();
    }
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    res.json(body);
  } catch (err) {
    log.error('List assets error', { userId, error: err.message });
    res.status(500).json({ error: err.message });
  }
});

export default router;
