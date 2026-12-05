/**
 * Public skills API — mirrors web/app/api/skills/route.ts.
 *
 * Reason it lives in the backend too: production CF routing sends
 * /api/* to Express (port 3001). The Next route at /api/skills works
 * locally but 404s through the public CDN until we either reconfigure
 * CF or expose the data here. This is the pragmatic fix — same loader,
 * same shape, zero new work for callers.
 *
 * No auth: skills catalog is public information.
 */
import { Router } from 'express';
import { loadSkills } from '../agent/skills/loader.js';

const router = Router();

// CF / front proxy on codebase.design strips the /api prefix before
// reaching Express, so we register the same handler on both paths.
// nginx in dev keeps /api intact; production sees /skills.
router.get(['/api/skills', '/skills'], (req, res) => {
  const surface = req.query.surface;
  const scaffold = req.query.scaffold;
  const includeBody = req.query.includeBody === '1';

  let skills = loadSkills();
  if (surface === 'starter' || surface === 'implicit') {
    skills = skills.filter((s) => s.surface === surface);
  }
  if (typeof scaffold === 'string' && scaffold.length > 0) {
    skills = skills.filter(
      (s) => s.scaffolds.length === 0 || s.scaffolds.includes(scaffold),
    );
  }

  const payload = skills.map((s) => ({
    name: s.name,
    description: s.description,
    surface: s.surface,
    scaffolds: s.scaffolds,
    requiredEnvVars: s.requiredEnvVars,
    starterPrompts: s.starterPrompts,
    ...(includeBody ? { body: s.body } : {}),
  }));

  // 60s cache: the catalog is read-only at runtime, regenerated only
  // when the backend restarts. Workspace starter chips refresh on
  // every page load — we don't need each user hammering the loader.
  res.set('cache-control', 'public, max-age=60');
  res.json({ skills: payload, count: payload.length });
});

export default router;
