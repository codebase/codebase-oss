/**
 * Project Secrets API — Express mirror of web/app/api/projects/[id]/secrets.
 *
 * Production CF routing sends /api/* to Express (port 3001), so the Next.js
 * handler at app/api/projects/[id]/secrets/route.ts never receives traffic
 * from the public domain — the workspace Secrets tab would 404. This file
 * is the production-reachable copy.
 *
 * Encryption layout mirrors web/lib/secrets/store.ts:
 *   • Per-project DEK lazily created on first secret-set, wrapped with
 *     SECRETS_MASTER_KEK and stored in projectKeys.
 *   • Each secret value encrypted with the project's unwrapped DEK,
 *     stored in projectSecrets as ciphertext + IV + tag + fingerprint.
 *
 * Auth: requireAuthOrSession + ownsProject (same middleware stack as
 * other /project/:id/* routes). Ownership is reverified in Convex too,
 * defense in depth.
 *
 * CF strips /api on some paths (we proved this for /api/skills), so each
 * handler is registered on both `/api/projects/...` and `/projects/...`.
 */
import { Router } from 'express';
import crypto from 'crypto';
import { ConvexHttpClient } from 'convex/browser';
import { createLogger } from '../lib/logger.js';
import { env } from '../lib/env.js';
import { requireAuthOrSession, ownsProject } from './oauth.js';
import { requireBrowserSessionCaller } from '../middleware/browserSession.js';
import { rateLimit } from '../middleware/rateLimit.js';
import {
  generateDek,
  wrapDek,
  unwrapDek,
  encryptValue,
} from '../services/projectSecretsCipher.js';

const log = createLogger('ProjectSecretsRoute');
const router = Router();

const KEK_VERSION = 1;

// F27/LH-03: every write costs a KEK-unwrap + GCM encrypt + Convex mutation,
// so the ceiling is flat across plan tiers — paying more doesn't buy the
// right to thrash the shared crypto/write path.
const SECRETS_WRITE_LIMIT = { capacity: 20, refillPerSec: 20 / 60 }; // 20 req/min
const SECRETS_WRITE_LIMITS = {
  anon: SECRETS_WRITE_LIMIT,
  free: SECRETS_WRITE_LIMIT,
  starter: SECRETS_WRITE_LIMIT,
  builder: SECRETS_WRITE_LIMIT,
  pro: SECRETS_WRITE_LIMIT,
};
const KEY_NAME_RE = /^[A-Z][A-Z0-9_]*$/;
const SCOPES = new Set(['preview', 'production', 'both']);
const BULK_LIMIT = 50;

let _api = null;
async function getApi() {
  if (_api) return _api;
  try {
    const mod = await import('../../convex/_generated/api.js');
    _api = { api: mod.api, internal: mod.internal };
    return _api;
  } catch (err) {
    log.warn('Convex API not generated', { error: err.message });
    return null;
  }
}

function convexClient() {
  const url =
    env.CONVEX_SELF_HOSTED_URL ||
    env.NEXT_PUBLIC_CONVEX_URL ||
    env.CONVEX_URL;
  if (!url) throw new Error('Convex URL not configured');
  const client = new ConvexHttpClient(url);
  const adminKey = env.CONVEX_SELF_HOSTED_ADMIN_KEY;
  if (adminKey) client.setAdminAuth(adminKey);
  return client;
}

function fingerprint(value) {
  const h = crypto.createHash('sha256').update(value, 'utf8').digest('base64url');
  return '…' + h.slice(-6);
}

function parseDotenvBulk(raw) {
  const out = [];
  const lines = raw.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice('export '.length).trim();
    const eqIdx = line.indexOf('=');
    if (eqIdx < 1) throw new Error(`line ${i + 1}: expected KEY=VALUE`);
    const keyName = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!KEY_NAME_RE.test(keyName)) {
      throw new Error(`line ${i + 1}: "${keyName}" is not a valid env var name`);
    }
    out.push({ keyName, value });
  }
  return out;
}

/**
 * Resolve the project's DEK, lazily creating it on first secret-set.
 * Returns the unwrapped DEK Buffer; caller is responsible for zeroing
 * it after use.
 */
async function getOrCreateDek(projectId, userId) {
  const apis = await getApi();
  if (!apis) throw new Error('Convex API unavailable');
  const client = convexClient();

  // Try to read existing wrapped DEK
  const wrapped = await client.query(apis.internal.projectSecrets.getProjectKey, {
    projectId,
    callerUserId: userId,
  });

  if (wrapped) {
    return unwrapDek({
      ciphertext: wrapped.wrappedDekCiphertext,
      iv: wrapped.wrappedDekIv,
      tag: wrapped.wrappedDekTag,
    });
  }

  // First secret for this project — generate + wrap + persist.
  const dek = generateDek();
  try {
    const wrappedDek = wrapDek(dek);
    await client.mutation(apis.internal.projectSecrets.ensureProjectKey, {
      projectId,
      callerUserId: userId,
      wrappedDekCiphertext: wrappedDek.ciphertext,
      wrappedDekIv: wrappedDek.iv,
      wrappedDekTag: wrappedDek.tag,
      kekVersion: KEK_VERSION,
    });
    // Another first save can win ensureProjectKey. Encrypt only with the
    // canonical persisted key, never with our possibly discarded proposal.
    const canonical = await client.query(apis.internal.projectSecrets.getProjectKey, {
      projectId,
      callerUserId: userId,
    });
    if (!canonical) throw new Error('Project encryption key unavailable');
    return unwrapDek({
      ciphertext: canonical.wrappedDekCiphertext,
      iv: canonical.wrappedDekIv,
      tag: canonical.wrappedDekTag,
    });
  } finally {
    dek.fill(0);
  }
}

/* ─── GET /api/projects/:id/secrets — list ──────────────────────────── */

async function listHandler(req, res) {
  const projectId = req.params.id;
  const userId = req.auth?.sub;
  if (!userId) return res.status(401).json({ error: 'unauthenticated' });
  if (!projectId) return res.status(400).json({ error: 'bad_request' });

  try {
    const apis = await getApi();
    if (!apis) return res.status(503).json({ error: 'service_unavailable' });
    const client = convexClient();
    const rows = await client.query(apis.internal.projectSecrets.listForProject, {
      projectId,
      callerUserId: userId,
    });
    res.set('cache-control', 'no-store');
    res.json({ secrets: rows });
  } catch (err) {
    log.warn('listForProject failed', { projectId, error: err.message });
    return res.status(500).json({ error: 'internal_error', message: err.message });
  }
}

/* ─── POST /api/projects/:id/secrets — single or bulk set ──────────── */

async function setHandler(req, res) {
  const projectId = req.params.id;
  const userId = req.auth?.sub;
  if (!userId) return res.status(401).json({ error: 'unauthenticated' });
  if (!projectId) return res.status(400).json({ error: 'bad_request' });

  const body = req.body || {};

  // Bulk mode
  if (body.mode === 'bulk') {
    if (typeof body.dotenv !== 'string') {
      return res.status(400).json({ error: 'bad_request', message: 'dotenv required' });
    }
    if (!SCOPES.has(body.scope)) {
      return res.status(400).json({ error: 'bad_request', message: 'invalid scope' });
    }
    let entries;
    try { entries = parseDotenvBulk(body.dotenv); }
    catch (err) { return res.status(400).json({ error: 'bad_request', message: err.message }); }
    if (entries.length === 0) return res.status(400).json({ error: 'bad_request', message: 'no valid lines' });
    if (entries.length > BULK_LIMIT) {
      return res.status(400).json({ error: 'bad_request', message: `bulk over ${BULK_LIMIT}-key limit` });
    }
    try {
      const apis = await getApi();
      const client = convexClient();
      let dek = await getOrCreateDek(projectId, userId);
      try {
        for (const { keyName, value } of entries) {
          if (!value) continue;
          const sealed = encryptValue(value, dek);
          await client.mutation(apis.internal.projectSecrets.setSecret, {
            projectId,
            callerUserId: userId,
            keyName,
            valueCiphertext: sealed.ciphertext,
            valueIv: sealed.iv,
            valueTag: sealed.tag,
            valueFingerprint: fingerprint(value),
            scope: body.scope,
          });
        }
      } finally {
        dek.fill(0);
      }
      return res.json({ ok: true, count: entries.length });
    } catch (err) {
      log.warn('bulk setSecret failed', { projectId, error: err.message });
      return res.status(500).json({ error: 'internal_error', message: err.message });
    }
  }

  // Single
  const { keyName, value, scope, hint } = body;
  if (!keyName || !KEY_NAME_RE.test(keyName)) {
    return res.status(400).json({ error: 'bad_request', message: 'invalid keyName (must be UPPER_SNAKE_CASE)' });
  }
  if (typeof value !== 'string' || !value) {
    return res.status(400).json({ error: 'bad_request', message: 'value required' });
  }
  if (value.length > 16 * 1024) {
    return res.status(400).json({ error: 'bad_request', message: 'value too large (max 16 KiB)' });
  }
  if (!SCOPES.has(scope)) {
    return res.status(400).json({ error: 'bad_request', message: 'invalid scope' });
  }
  try {
    const apis = await getApi();
    const client = convexClient();
    let dek = await getOrCreateDek(projectId, userId);
    try {
      const sealed = encryptValue(value, dek);
      await client.mutation(apis.internal.projectSecrets.setSecret, {
        projectId,
        callerUserId: userId,
        keyName,
        valueCiphertext: sealed.ciphertext,
        valueIv: sealed.iv,
        valueTag: sealed.tag,
        valueFingerprint: fingerprint(value),
        hint,
        scope,
      });
    } finally {
      dek.fill(0);
    }
    return res.json({ ok: true });
  } catch (err) {
    log.warn('setSecret failed', { projectId, error: err.message });
    return res.status(500).json({ error: 'internal_error', message: err.message });
  }
}

/* ─── DELETE /api/projects/:id/secrets/:name ────────────────────────── */

async function deleteHandler(req, res) {
  const projectId = req.params.id;
  const keyName = req.params.name;
  const userId = req.auth?.sub;
  if (!userId) return res.status(401).json({ error: 'unauthenticated' });
  if (!keyName || !KEY_NAME_RE.test(keyName)) {
    return res.status(400).json({ error: 'bad_request', message: 'invalid keyName' });
  }
  try {
    const apis = await getApi();
    const client = convexClient();
    await client.mutation(apis.internal.projectSecrets.deleteSecret, {
      projectId,
      callerUserId: userId,
      keyName,
    });
    return res.json({ ok: true });
  } catch (err) {
    log.warn('deleteSecret failed', { projectId, keyName, error: err.message });
    return res.status(500).json({ error: 'internal_error', message: err.message });
  }
}

// Both /api/projects/... AND /projects/... — CF strips the prefix on
// some paths. Same pattern we used for /api/skills.
router.get(
  ['/api/projects/:id/secrets', '/projects/:id/secrets'],
  requireAuthOrSession,
  requireBrowserSessionCaller,
  ownsProject(),
  listHandler,
);
router.post(
  ['/api/projects/:id/secrets', '/projects/:id/secrets'],
  requireAuthOrSession,
  requireBrowserSessionCaller,
  ownsProject(),
  rateLimit({ family: 'secrets-write', limits: SECRETS_WRITE_LIMITS }),
  setHandler,
);
router.delete(
  ['/api/projects/:id/secrets/:name', '/projects/:id/secrets/:name'],
  requireAuthOrSession,
  requireBrowserSessionCaller,
  ownsProject(),
  rateLimit({ family: 'secrets-write', limits: SECRETS_WRITE_LIMITS }),
  deleteHandler,
);

export default router;
