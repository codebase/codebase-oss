/**
 * @openapi
 * /api/v1/proof/latest:
 *   get:
 *     summary: Latest recorded proof run
 *     description: "The probe results the release chain recorded for the newest release: for each live probe (agent journey, publish, Base mini app), how many checks passed. Public; cached for about a minute. Shown on https://codebase.design/proof."
 *     tags: [Proof]
 *     security: []
 *     responses:
 *       200:
 *         description: Newest run
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 releaseSha: { type: string, example: bbaf510c }
 *                 releaseName: { type: string, example: engine32 }
 *                 recordedAt: { type: integer, description: 'Unix time in milliseconds' }
 *                 ok: { type: boolean, description: 'Every probe passed every check' }
 *                 runs:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       probe: { type: string, example: agent-journey-smoke }
 *                       passed: { type: integer }
 *                       total: { type: integer }
 *                       durationMs: { type: integer }
 *                       notes: { type: string }
 *       404:
 *         description: No run has been recorded yet
 *
 * /api/v1/proof/runs:
 *   post:
 *     summary: Record a proof run (operators)
 *     description: "Stores the probe results for a release. Needs a key with the admin:* scope; the release chain posts here through web/scripts/proof-report.mjs."
 *     tags: [Proof]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [releaseSha, releaseName, runs]
 *             properties:
 *               releaseSha: { type: string, description: 'Git SHA, 7 to 40 hex characters' }
 *               releaseName: { type: string, maxLength: 80 }
 *               runs:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 20
 *                 items:
 *                   type: object
 *                   required: [probe, passed, total]
 *                   properties:
 *                     probe: { type: string, maxLength: 80 }
 *                     passed: { type: integer, minimum: 0 }
 *                     total: { type: integer, minimum: 0 }
 *                     durationMs: { type: integer, minimum: 0 }
 *                     notes: { type: string, maxLength: 500 }
 *     responses:
 *       201:
 *         description: Recorded
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       403:
 *         description: The key does not hold admin:*
 */
import { Router } from 'express';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { convexMutation as realConvexMutation, convexQuery as realConvexQuery } from '../../lib/convexClient.js';
import { createLogger } from '../../lib/logger.js';

const log = createLogger('V1Proof');

export const LATEST_CACHE_MS = 60_000;

const SHA = /^[0-9a-f]{7,40}$/;
const PRINTABLE = /^[^\p{Cc}]*$/u;
const MAX = { releaseName: 80, runs: 20, probe: 80, checks: 10_000, durationMs: 24 * 60 * 60 * 1000, notes: 500 };

const isInt = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;

function text(value, field, max) {
  if (typeof value !== 'string') return { error: `${field} must be a string` };
  const trimmed = value.trim();
  if (!trimmed) return { error: `${field} must not be empty` };
  if (trimmed.length > max) return { error: `${field} must be at most ${max} characters` };
  if (!PRINTABLE.test(trimmed)) return { error: `${field} must not contain control characters` };
  return { value: trimmed };
}

/**
 * Checks and normalises a POST /api/v1/proof/runs body.
 * @returns {{ ok: true, value: object } | { ok: false, error: string }}
 */
export function validateProofRun(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'body must be a JSON object' };
  const sha = typeof body.releaseSha === 'string' ? body.releaseSha.trim().toLowerCase() : '';
  if (!SHA.test(sha)) return { ok: false, error: 'releaseSha must be 7 to 40 hex characters' };
  const name = text(body.releaseName, 'releaseName', MAX.releaseName);
  if (name.error) return { ok: false, error: name.error };
  if (!Array.isArray(body.runs) || body.runs.length === 0 || body.runs.length > MAX.runs) {
    return { ok: false, error: `runs must be an array of 1 to ${MAX.runs} probes` };
  }
  const runs = [];
  for (const run of body.runs) {
    if (!run || typeof run !== 'object') return { ok: false, error: 'runs entries must be objects' };
    const probe = text(run.probe, 'probe', MAX.probe);
    if (probe.error) return { ok: false, error: probe.error };
    if (!isInt(run.total, MAX.checks)) return { ok: false, error: `total must be an integer from 0 to ${MAX.checks}` };
    if (!isInt(run.passed, run.total)) return { ok: false, error: 'passed must be an integer from 0 to total' };
    const out = { probe: probe.value, passed: run.passed, total: run.total };
    if (run.durationMs !== undefined) {
      if (!isInt(run.durationMs, MAX.durationMs)) return { ok: false, error: 'durationMs must be an integer of at most one day' };
      out.durationMs = run.durationMs;
    }
    if (run.notes !== undefined) {
      if (typeof run.notes !== 'string' || run.notes.length > MAX.notes || !PRINTABLE.test(run.notes)) {
        return { ok: false, error: `notes must be plain text of at most ${MAX.notes} characters` };
      }
      if (run.notes.trim()) out.notes = run.notes.trim();
    }
    runs.push(out);
  }
  return { ok: true, value: { releaseSha: sha, releaseName: name.value, runs } };
}

async function defaultLoadInternal() {
  const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
  return mod?.internal?.proofRuns ?? null;
}

/**
 * The routes with their Convex access injectable, so the contract is tested
 * without the generated API on the module path.
 */
export function createProofRoutes({
  loadInternal = defaultLoadInternal,
  convexQuery = realConvexQuery,
  convexMutation = realConvexMutation,
  now = Date.now,
} = {}) {
  const router = Router();
  // The page reads this on every visit; one Convex read a minute is plenty.
  let cache = { value: undefined, expiresAt: 0 };

  router.get('/api/v1/proof/latest', async (_req, res) => {
    if (cache.expiresAt <= now()) {
      const internal = await loadInternal();
      if (!internal?.latest) return res.status(503).json({ error: 'Proof runs unavailable' });
      try {
        cache = { value: await convexQuery(internal.latest, {}), expiresAt: now() + LATEST_CACHE_MS };
      } catch (err) {
        log.error('proof latest read failed', { error: err.message });
        return res.status(503).json({ error: 'Proof runs unavailable' });
      }
    }
    res.set('Cache-Control', `public, max-age=${LATEST_CACHE_MS / 1000}`);
    if (!cache.value) return res.status(404).json({ error: 'No proof run recorded yet' });
    const { releaseSha, releaseName, recordedAt, ok, runs } = cache.value;
    res.json({ releaseSha, releaseName, recordedAt, ok, runs });
  });

  router.post('/api/v1/proof/runs', requireApiKey({ scopes: ['admin:*'] }), async (req, res) => {
    const checked = validateProofRun(req.body);
    if (!checked.ok) return res.status(400).json({ error: checked.error });
    const internal = await loadInternal();
    if (!internal?.record) return res.status(503).json({ error: 'Proof runs unavailable' });
    try {
      const result = await convexMutation(internal.record, checked.value);
      cache = { value: undefined, expiresAt: 0 };
      res.status(201).json({
        releaseSha: checked.value.releaseSha,
        releaseName: checked.value.releaseName,
        recordedAt: result.recordedAt,
        ok: result.ok,
      });
    } catch (err) {
      log.error('proof run write failed', { error: err.message });
      res.status(503).json({ error: 'Proof runs unavailable' });
    }
  });

  return router;
}

export default createProofRoutes();
