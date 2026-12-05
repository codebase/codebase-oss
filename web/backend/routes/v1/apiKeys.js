/**
 * @openapi
 * /api/v1/api-keys:
 *   post:
 *     summary: Create an API key
 *     description: Generate a new scoped API key. The raw key is returned ONCE — store it securely.
 *     tags: [API Keys]
 *     security:
 *       - BearerAuth: []
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [name, scopes]
 *             properties:
 *               name: { type: string, description: 'Human label for this key' }
 *               scopes: { type: array, items: { type: string, enum: ['inference','projects:read','projects:write','builds:read','builds:write','deploys:read','deploys:write','gallery:read','gallery:write','billing:read','billing:write','chat:read','chat:write','chat:admin','admin:*'] } }
 *               environment: { type: string, enum: [live, test], default: live }
 *               expiresInDays: { type: integer, description: 'Days until expiry (omit for no expiry)' }
 *               budgetCredits: { type: integer, nullable: true, description: 'Lifetime credit limit for builds started, and inference calls made, with this key (omit or null for no limit). An inference call is checked before it runs and debited after, so it can overshoot the limit by at most its own cost. Builds running at once share it: a build is refused with 402 key-budget-exhausted when what is left, less the estimated spend of builds still running on the key, cannot fit the smallest build (10 credits), and a running build is stopped once its estimate passes its share. The real cost is always charged, so spend can end above the limit by at most the final delta of one build (its last live estimate vs its final debit, for each build running when the line is reached); creditsRemaining then reads 0 and the next build is refused.' }
 *     responses:
 *       201:
 *         description: Key created — raw key returned once
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 key: { type: string, description: 'Raw API key (shown once)' }
 *                 prefix: { type: string }
 *                 name: { type: string }
 *                 scopes: { type: array, items: { type: string } }
 *                 expiresAt: { type: integer, nullable: true }
 *                 budgetCredits: { type: integer, nullable: true }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — API key auth requires admin:* scope
 *       500:
 *         description: Internal server error
 *   get:
 *     summary: List your API keys
 *     description: Returns all keys for the authenticated user (prefix only, never the raw key).
 *     tags: [API Keys]
 *     security:
 *       - BearerAuth: []
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Key list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 keys:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       prefix: { type: string }
 *                       name: { type: string }
 *                       scopes: { type: array, items: { type: string } }
 *                       environment: { type: string }
 *                       lastUsedAt: { type: integer, nullable: true }
 *                       expiresAt: { type: integer, nullable: true }
 *                       createdAt: { type: integer }
 *                       budgetCredits: { type: integer, nullable: true, description: 'Owner-set lifetime credit limit; null = no limit. Spend can end above it by at most the final delta of one build, since the real cost is always charged' }
 *                       creditsSpent: { type: integer, description: 'Credits debited for builds this key started' }
 *                       creditsRemaining: { type: integer, nullable: true, description: 'budgetCredits minus creditsSpent, floored at 0; null = no limit' }
 *                       buildCount: { type: integer, description: 'Builds started with this key' }
 *                       lastBuildAt: { type: integer, nullable: true }
 *                       connectedApp: { type: boolean, description: 'Present and true for an app connected over OAuth (MCP connector); it can be limited and revoked but not rotated' }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — API key auth requires admin:* scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/api-keys/{prefix}:
 *   patch:
 *     summary: Set an API key's spending limit
 *     description: Set, change, or clear (null) the lifetime credit limit for builds started with this key. A key cannot change its own limit.
 *     tags: [API Keys]
 *     security:
 *       - BearerAuth: []
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: prefix
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [budgetCredits]
 *             properties:
 *               budgetCredits: { type: integer, nullable: true }
 *     responses:
 *       200:
 *         description: Limit updated
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 prefix: { type: string }
 *                 budgetCredits: { type: integer, nullable: true }
 *                 creditsSpent: { type: integer }
 *                 creditsRemaining: { type: integer, nullable: true }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — admin:* scope required, or the key tried to change its own limit
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 *   delete:
 *     summary: Revoke an API key
 *     tags: [API Keys]
 *     security:
 *       - BearerAuth: []
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: prefix
 *         required: true
 *         schema: { type: string }
 *         description: Key prefix (first 8 chars shown in list)
 *     responses:
 *       200:
 *         description: Key revoked
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 prefix: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — API key auth requires admin:* scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 */
import { Router } from 'express';
import { API_KEY_RANDOM_BYTES, API_KEY_PREFIX_LEN } from '../../constants/api.js';
import { randomBytes } from 'crypto';
import { hashKey, requireApiKey } from '../../middleware/apiKeyAuth.js';
import { convexQuery, convexMutation } from '../../lib/convexClient.js';
import { createLogger } from '../../lib/logger.js';
import { requireAuthOrSession } from '../oauth.js';
import { keyBudgetUsage, parseBudgetCredits } from '../../lib/apiKeyBudget.js';

const log = createLogger('V1ApiKeys');
const router = Router();

const VALID_SCOPES = new Set([
  'inference', 'projects:read', 'projects:write', 'builds:read', 'builds:write',
  'deploys:read', 'deploys:write', 'gallery:read', 'gallery:write',
  'billing:read', 'billing:write', 'chat:read', 'chat:write', 'chat:admin', 'admin:*',
]);

// Scopes a normal session user must never be able to self-grant — minting
// these would hand any signed-up user cross-tenant/admin reach (C2). Only a
// caller already presenting an admin:* API key may issue them.
const PRIVILEGED_SCOPES = new Set(['admin:*', 'chat:admin']);

// Minting, limiting, rotating and revoking keys (and connected-app grants,
// which are key rows) is for the owner at the keyboard. A CLI or device-flow
// bearer token could otherwise mint a permanent key with scopes it does not
// hold, or lift and revoke other keys' limits.
function requireApiKeyManagerAuth({ manage = true } = {}) {
  return (req, res, next) => {
    if (req.headers['x-api-key']) {
      req.isAdminKeyCaller = true; // admin:* key holder — may mint any scope
      return requireApiKey({ scopes: ['admin:*'] })(req, res, next);
    }

    return requireAuthOrSession(req, res, () => {
      req.userId = req.auth?.sub || req.session?.userId || req.user?.id || null;
      if (!req.userId) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      if (manage && req.auth?.client_id !== 'session') {
        return res.status(403).json({ error: 'API keys can only be managed from a signed-in browser session' });
      }
      req.isAdminKeyCaller = false;
      next();
    });
  };
}

function normalizeCreateRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'request body must be an object' };
  }

  const { name, scopes, environment, expiresInDays } = body;
  const budget = parseBudgetCredits(body.budgetCredits);
  if (budget.error) return { error: budget.error };
  if (typeof name !== 'string' || !name.trim()) {
    return { error: 'name is required' };
  }

  if (!Array.isArray(scopes) || scopes.length === 0) {
    return { error: 'at least one scope is required' };
  }

  const normalizedScopes = [];
  for (const scope of scopes) {
    if (typeof scope !== 'string' || !VALID_SCOPES.has(scope)) {
      return { error: `Invalid scope: ${scope}` };
    }
    if (!normalizedScopes.includes(scope)) normalizedScopes.push(scope);
  }

  const env = environment ?? 'live';
  if (env !== 'live' && env !== 'test') {
    return { error: 'environment must be live or test' };
  }

  let expiresAt = null;
  if (expiresInDays !== undefined && expiresInDays !== null) {
    if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 3650) {
      return { error: 'expiresInDays must be an integer from 1 to 3650' };
    }
    expiresAt = Date.now() + expiresInDays * 86400000;
  }

  return {
    value: {
      name: name.trim(),
      scopes: normalizedScopes,
      environment: env,
      expiresAt,
      budgetCredits: budget.value,
    },
  };
}

async function loadGeneratedApi() {
  try {
    const mod = await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'));
    // apiKeys.* are internalMutation/internalQuery (backend-only, unreachable
    // from the browser), so they live under `internal`, not the public `api`.
    return mod.internal ?? null;
  } catch {
    return null;
  }
}

router.post('/api/v1/api-keys', requireApiKeyManagerAuth(), async (req, res) => {
  const normalized = normalizeCreateRequest(req.body);
  if (normalized.error) return res.status(400).json({ error: normalized.error });

  const { name, scopes, environment: env, expiresAt, budgetCredits } = normalized.value;

  // C2: a session user (not an admin:* key holder) cannot mint privileged
  // scopes — otherwise any signed-up account self-promotes to tenant-admin.
  if (!req.isAdminKeyCaller) {
    const escalated = scopes.filter((s) => PRIVILEGED_SCOPES.has(s));
    if (escalated.length > 0) {
      log.warn('Blocked privileged-scope API key creation', { userId: req.userId, escalated });
      return res.status(403).json({ error: `scope not permitted: ${escalated.join(', ')}` });
    }
  }
  const raw = `cb_${env}_${randomBytes(API_KEY_RANDOM_BYTES).toString('base64url')}`;
  const prefix = raw.slice(0, API_KEY_PREFIX_LEN);
  const keyHash = hashKey(raw);

  try {
    const internal = await loadGeneratedApi();

    if (!internal?.apiKeys?.create) {
      return res.status(503).json({ error: 'Convex unavailable' });
    }

    await convexMutation(internal.apiKeys.create, {
      userId: req.userId, keyHash, prefix, name, scopes, environment: env,
      expiresAt, createdAt: Date.now(), budgetCredits,
    });

    res.status(201).json({ key: raw, prefix, name, scopes, environment: env, expiresAt, budgetCredits });
  } catch (err) {
    log.error('Failed to create API key', { error: err.message });
    res.status(500).json({ error: 'Failed to create key' });
  }
});

router.get('/api/v1/api-keys', requireApiKeyManagerAuth({ manage: false }), async (req, res) => {
  try {
    const internal = await loadGeneratedApi();

    if (!internal?.apiKeys?.listByUser) return res.status(503).json({ error: 'Convex unavailable' });

    const keys = await convexQuery(internal.apiKeys.listByUser, { userId: req.userId });
    res.json({
      keys: (keys || []).filter(k => !k.revokedAt).map(k => ({
        prefix: k.prefix, name: k.name, scopes: k.scopes,
        environment: k.environment, lastUsedAt: k.lastUsedAt || null,
        expiresAt: k.expiresAt || null, createdAt: k.createdAt,
        ...keyBudgetUsage(k),
        buildCount: k.buildCount || 0,
        lastBuildAt: k.lastBuildAt || null,
        // An app connected over OAuth (claude.ai, ChatGPT): revocable and
        // budgeted like a key, but there is no secret to show or rotate.
        ...(k.oauthClientId ? { connectedApp: true } : {}),
      })),
    });
  } catch (err) {
    log.warn('v1.list_api_keys failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list keys' });
  }
});

router.patch('/api/v1/api-keys/:prefix', requireApiKeyManagerAuth(), async (req, res) => {
  const body = req.body;
  if (!body || typeof body !== 'object' || !('budgetCredits' in body)) {
    return res.status(400).json({ error: 'budgetCredits is required (a number, or null for no limit)' });
  }
  const budget = parseBudgetCredits(body.budgetCredits);
  if (budget.error) return res.status(400).json({ error: budget.error });

  // The limit exists to bound the agent holding the key; that agent must not
  // be able to lift it, even with admin:*.
  if (req.apiKey?.prefix && req.apiKey.prefix === req.params.prefix) {
    return res.status(403).json({ error: 'An API key cannot change its own spending limit' });
  }

  try {
    const internal = await loadGeneratedApi();
    if (!internal?.apiKeys?.setBudget) return res.status(503).json({ error: 'Convex unavailable' });

    const result = await convexMutation(internal.apiKeys.setBudget, {
      userId: req.userId, prefix: req.params.prefix, budgetCredits: budget.value,
    });
    if (!result) return res.status(404).json({ error: 'Key not found' });

    res.json({ prefix: req.params.prefix, ...keyBudgetUsage(result) });
  } catch (err) {
    log.warn('v1.set_api_key_budget failed', { error: err.message });
    res.status(500).json({ error: 'Failed to update key budget' });
  }
});

router.delete('/api/v1/api-keys/:prefix', requireApiKeyManagerAuth(), async (req, res) => {
  try {
    const internal = await loadGeneratedApi();

    if (!internal?.apiKeys?.revoke) return res.status(503).json({ error: 'Convex unavailable' });

    const result = await convexMutation(internal.apiKeys.revoke, {
      userId: req.userId, prefix: req.params.prefix,
    });
    if (!result) return res.status(404).json({ error: 'Key not found' });

    res.json({ success: true, prefix: req.params.prefix });
  } catch (err) {
    log.warn('v1.delete_api_key failed', { error: err.message });
    res.status(500).json({ error: 'Failed to revoke key' });
  }
});

/**
 * @openapi
 * /api/v1/api-keys/{prefix}/rotate:
 *   post:
 *     summary: Rotate an API key
 *     description: Atomically creates a new key with the same scopes and revokes the old one. Returns the new raw key (shown once).
 *     tags: [API Keys]
 *     security:
 *       - BearerAuth: []
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: prefix
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Key rotated — new key returned once
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 newKey: { type: string }
 *                 newPrefix: { type: string }
 *                 revokedPrefix: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — API key auth requires admin:* scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 */
router.post('/api/v1/api-keys/:prefix/rotate', requireApiKeyManagerAuth(), async (req, res) => {
  try {
    const internal = await loadGeneratedApi();
    if (!internal?.apiKeys?.listByUser || !internal?.apiKeys?.rotate) {
      return res.status(503).json({ error: 'Convex unavailable' });
    }

    // Find the old key for its environment (the new secret's prefix)
    const keys = await convexQuery(internal.apiKeys.listByUser, { userId: req.userId });
    const oldKey = (keys || []).find(k => k.prefix === req.params.prefix && !k.revokedAt);
    if (!oldKey) return res.status(404).json({ error: 'Key not found' });
    if (oldKey.oauthClientId) {
      return res.status(400).json({ error: 'A connected app has no key to rotate. Revoke it and reconnect the app instead.' });
    }

    // Create new key with same scopes
    const env = oldKey.environment || 'live';
    const raw = `cb_${env}_${randomBytes(API_KEY_RANDOM_BYTES).toString('base64url')}`;
    const prefix = raw.slice(0, API_KEY_PREFIX_LEN);

    // One transaction copies the old key as it is now (scopes, limit, spend)
    // and revokes it, so spend landing mid-rotation is kept and a concurrent
    // rotation cannot mint a second live key.
    const rotated = await convexMutation(internal.apiKeys.rotate, {
      userId: req.userId,
      oldPrefix: req.params.prefix,
      newPrefix: prefix,
      newKeyHash: hashKey(raw),
    });
    if (!rotated?.ok) {
      if (rotated?.reason === 'connector_grant') {
        return res.status(400).json({ error: 'A connected app has no key to rotate. Revoke it and reconnect the app instead.' });
      }
      return res.status(404).json({ error: 'Key not found' });
    }

    res.json({ newKey: raw, newPrefix: prefix, revokedPrefix: req.params.prefix });
  } catch (err) {
    log.warn('v1.rotate_api_key failed', { error: err.message });
    res.status(500).json({ error: 'Failed to rotate key' });
  }
});

export default router;
