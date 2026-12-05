/**
 * Agent API Routes
 *
 * REST endpoint for external agents (openclaw, etc.) to build web apps.
 * Runs a headless build — no Q&A, no plan approval, straight to code.
 *
 * POST /api/agent/build  { prompt, model?, apiKey? }  (key also via Bearer / x-api-key)
 *   → { projectId, url, files, summary, model, buildTimeMs }
 */
import { Router } from 'express';
import { createSession, persistSession } from '../agent/sessionManager.js';
import { runBuildTurn } from '../agent/nativeStreamProcessor.js';
import { createCollectingBuildEventSink } from '../agent/buildEventSink.js';
import { DEFAULT_MODEL } from '../providers/registry.js';
import { planNeedsBackend, detectBackendNeeds, provisionBackend } from '../lib/trailbaseOrchestrator.js';
import { ensureBackendCapability } from '../lib/backendCapability.js';
import { createLogger } from '../lib/logger.js';
import { isDev, isTest } from '../lib/env.js';
import { captureError } from '../lib/sentry.js';
import { projectService } from '../services/projectService.js';
import { convexQuery } from '../lib/convexClient.js';
import { hashKey } from '../middleware/apiKeyAuth.js';
import { inlineAttachments } from '../lib/inlineAttachments.js';
import { idempotency } from '../lib/idempotency.js';
import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';
import archiver from 'archiver';
import { appendProjectSource } from '../services/projectExportService.js';
import { writeAgentsMd } from '../ws/agentsmd.js';
import { buildHandoff } from '../lib/agentHandoff.js';
import { checkBuildAllowed } from '../services/creditService.js';
import { bindKeyBudgetToBuild, releaseKeyBudget, reserveKeyBudget } from '../lib/apiKeyBudget.js';
import { awaitPostDoneSummary } from '../agent/nativeStream/postDoneTail.js';

const log = createLogger('AgentAPI');
const router = Router();

/** Env-based API keys for agent access (comma-separated) */
const AGENT_API_KEYS = new Set(
  (process.env.AGENT_API_KEYS || '').split(',').map(k => k.trim()).filter(Boolean)
);

/** Stable, non-reversible id for a key — used to bind a project to its builder. */
const keyId = (k) => crypto.createHash('sha256').update(String(k)).digest('hex').slice(0, 16);

/** Sidecar file that binds a project to the key that built it (never shipped in exports). */
const OWNER_FILE = '.codebase-agent-owner.json';

/**
 * Simple API key auth middleware.
 * If AGENT_API_KEYS is not configured, allows all requests (dev mode only).
 */
/**
 * Verify a self-serve dashboard (v1) API key: SHA-256 → Convex lookup, not
 * revoked/expired, holding a build-capable scope. Returns the record or null.
 * This is the key a normal user creates in the app (Settings → API Keys).
 */
async function verifyDashboardKey(raw) {
  try {
    const internal = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal;
    if (!internal?.apiKeys?.getByHash) return null;
    const record = await convexQuery(internal.apiKeys.getByHash, { keyHash: hashKey(raw) });
    if (!record || record.revokedAt) return null;
    if (record.expiresAt && record.expiresAt < Date.now()) return null;
    const scopes = new Set(record.scopes || []);
    if (!scopes.has('admin:*') && !scopes.has('builds:write')) return null;
    return record;
  } catch {
    return null;
  }
}

/**
 * Auth for the simple headless surface. Accepts EITHER a legacy env partner key
 * (AGENT_API_KEYS) OR a self-serve dashboard key (scoped builds:write). Either
 * way req.agentKeyId is the stable hash used to bind a project to its builder,
 * so only that key can download it. Fails closed in production.
 */
export async function authMiddleware(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const key = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    // Never from the query string: URLs are logged by every proxy on the way.
    : req.body?.apiKey || req.headers['x-api-key'] || '';

  // 1. Legacy env partner key.
  if (key && AGENT_API_KEYS.has(key)) {
    req.agentKeyId = keyId(key);
    return next();
  }
  // 2. Self-serve dashboard key — the normal path for app users.
  if (key) {
    const record = await verifyDashboardKey(key);
    if (record) {
      req.agentKeyId = keyId(key);
      req.apiKeyUserId = record.userId;
      req.apiKeyScopes = record.scopes || [];
      req.apiKeyRecord = record;
      return next();
    }
  }
  // 3. No env keys configured → open on an explicitly declared dev/test host,
  // fail closed everywhere else. Deliberately NOT `NODE_ENV !== 'production'`:
  // a production host booted without NODE_ENV reads as "not production", and
  // since self-serve dashboard keys are the normal path, AGENT_API_KEYS is
  // routinely empty — that combination served this entire API unauthenticated.
  // Safety is never inferred from an absent variable (bd code-yk5s).
  if (AGENT_API_KEYS.size === 0 && (isDev || isTest)) {
    req.agentKeyId = 'dev';
    return next();
  }
  return res.status(401).json({ error: 'Invalid or missing API key' });
}


// A partner-named user becomes the project's owner and a directory name.
const PARTNER_USER_ID = /^[A-Za-z0-9@._:+-]{1,128}$/;

/**
 * Who a headless build runs as. A dashboard key builds as, and bills, its
 * owner. Only a trusted legacy partner key may name the user in the body,
 * and the name must be a plain identifier (never an anonymous id).
 * Returns `{ userId }` or `{ error }`.
 */
export function resolveAgentUserId(keyRecord, bodyUserId) {
  if (keyRecord) return { userId: keyRecord.userId };
  if (bodyUserId === undefined || bodyUserId === null) return { userId: 'agent' };
  if (typeof bodyUserId !== 'string' || !PARTNER_USER_ID.test(bodyUserId)
    || bodyUserId.startsWith('anon_') || /^\.+$/.test(bodyUserId)) {
    return { error: 'userId must be 1-128 letters, digits or @._:+- characters' };
  }
  return { userId: bodyUserId };
}

/**
 * Build the prompt for a headless (no Q&A, no plan) build.
 */
function buildHeadlessPrompt(prompt) {
  return `Build this project. The user's request is below — implement it fully.

"${prompt}"

Create all necessary files (index.html, styles, scripts). Make it look polished and professional — pick distinctive fonts, a cohesive color palette, and purposeful animations. Keep going until every file is written and the project is complete. Do not stop after partial work. All design guidance is in AGENTS.md.`;
}

/**
 * Compute the preview URL for a project.
 */
function getPreviewUrl(projectId) {
  const publicHost = process.env.PUBLIC_BACKEND_HOST || 'localhost';
  const PORT = process.env.PORT || 3001;
  const isHttps = process.env.NODE_ENV === 'production' || publicHost !== 'localhost';
  const protocol = isHttps ? 'https' : 'http';

  return process.env.NODE_ENV === 'production'
    ? `${protocol}://${publicHost}/api/preview/${projectId}/`
    : `${protocol}://${publicHost}:${PORT}/preview/${projectId}/`;
}

/**
 * Public download URL for a project's source zip.
 */
function getExportUrl(projectId) {
  const publicHost = process.env.PUBLIC_BACKEND_HOST || 'localhost';
  const PORT = process.env.PORT || 3001;
  const isHttps = process.env.NODE_ENV === 'production' || publicHost !== 'localhost';
  const protocol = isHttps ? 'https' : 'http';
  const base = process.env.NODE_ENV === 'production'
    ? `${protocol}://${publicHost}`
    : `${protocol}://${publicHost}:${PORT}`;
  return `${base}/api/agent/projects/${projectId}/export`;
}

/** Bind a project on disk to the key that built it. */
async function writeAgentOwner(projectDir, agentKeyId) {
  if (!projectDir || !agentKeyId) return;
  try {
    await fs.writeFile(
      path.join(projectDir, OWNER_FILE),
      JSON.stringify({ keyId: agentKeyId, boundAt: Date.now() }),
      'utf-8',
    );
  } catch (err) {
    log.warn('failed to bind agent owner', { error: err.message });
  }
}

/** Read the builder key id a project is bound to (null if unbound). */
async function readAgentOwner(projectDir) {
  try {
    const raw = await fs.readFile(path.join(projectDir, OWNER_FILE), 'utf-8');
    return JSON.parse(raw).keyId || null;
  } catch {
    return null;
  }
}

/**
 * Resolve a project ONLY if the calling key built it. Returns the project, or
 * writes a 404 and returns null. We 404 (not 403) on every failure — unbound
 * project, wrong key, missing project — so a caller can't probe for the
 * existence of projects built by other keys or by the browser app.
 */
async function ownedProjectOr404(req, res) {
  const project = await projectService.getProject(req.params.projectId).catch(() => null);
  if (!project || !project.path) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  const owner = await readAgentOwner(project.path);
  if (!owner || owner !== req.agentKeyId) {
    res.status(404).json({ error: 'Project not found' });
    return null;
  }
  return project;
}

/**
 * Idempotency-Key for the synchronous build. Keys are scoped to the dashboard
 * key's user when there is one, else to the partner key. The pending window
 * covers queue wait plus the 15-minute build timeout, so a duplicate sent
 * while the first build runs gets 409 instead of a second build.
 */
const agentBuildIdempotency = idempotency({
  owner: (req) => (req.apiKeyUserId ? `user:${req.apiKeyUserId}` : req.agentKeyId ? `agentkey:${req.agentKeyId}` : null),
  pendingTtlSeconds: 30 * 60,
});
/** Same status mapping as /api/v1/builds for a refused build. */
function buildDeniedStatus(code) {
  if (code === 'concurrent-builds') return 429;
  if (code === 'project-cap') return 409;
  if (code === 'circuit-open' || code === 'billing_unavailable') return 503;
  if (['banned', 'suspended', 'model-blocked', 'model-daily-cap'].includes(code)) return 403;
  return 402;
}

/**
 * Owner controls for a dashboard-key build: the key's spending limit, then
 * the owner account's credit gate. Returns `{ denial }` or `{ reservation }`;
 * the caller must release the reservation when the build ends.
 */
async function dashboardKeyBuildAccess(record, modelId) {
  // Checked and reserved in one synchronous step, before any await, so
  // simultaneous requests on one key cannot both pass (lib/apiKeyBudget.js).
  const { denial, reservation } = reserveKeyBudget(record);
  if (denial) return { denial };
  let refusal;
  try {
    const access = await checkBuildAllowed(record.userId, modelId, { prospectiveProject: true });
    if (access?.allowed) return { reservation };
    refusal = access;
  } catch (err) {
    log.warn('Agent build preflight unavailable — refusing build', { error: err.message });
    refusal = {
      code: 'billing_unavailable',
      reason: 'Billing is temporarily unavailable. Please retry shortly — you have not been charged.',
    };
  }
  releaseKeyBudget(null, reservation);
  return { denial: refusal };
}

// ─── Routes ─────────────────────────────────────────────────────────────────

/**
 * POST /api/agent/build
 *
 * Run a headless build from a text prompt. Returns when the build completes.
 * Send an Idempotency-Key header to make retries safe (see lib/idempotency.js).
 *
 * Body: { prompt: string, model?: string, userId?: string }
 * Response: { projectId, url, files, summary, model, buildTimeMs }
 */
router.post('/agent/build', authMiddleware, agentBuildIdempotency, async (req, res) => {
  const start = Date.now();
  const { prompt, model, userId, attachments } = req.body || {};

  if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
    return res.status(400).json({ error: 'Missing required field: prompt' });
  }

  // Optional text attachments (spec/context files) — inlined as fenced,
  // untrusted-input blocks. Text only; capped in count + total size.
  const inlined = inlineAttachments(prompt.trim(), attachments);
  if (inlined.error) return res.status(400).json({ error: inlined.error });

  const modelId = model || DEFAULT_MODEL;
  const keyRecord = req.apiKeyRecord || null;
  const owner = resolveAgentUserId(keyRecord, userId);
  if (owner.error) return res.status(400).json({ error: owner.error });
  const agentUserId = owner.userId;
  let keyReservation = null;
  if (keyRecord) {
    const { denial, reservation } = await dashboardKeyBuildAccess(keyRecord, modelId);
    keyReservation = reservation || null;
    if (denial) {
      const code = denial.code || 'build_not_allowed';
      return res.status(buildDeniedStatus(code)).json({
        error: code,
        error_description: denial.reason || 'This build is not currently allowed.',
        code,
        ...(Number.isFinite(denial.creditsRemaining) ? { creditsRemaining: denial.creditsRemaining } : {}),
        ...(denial.keyBudget ? { keyBudget: denial.keyBudget } : {}),
      });
    }
  }
  const sessionId = `agent-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  log.info('Agent build request', { sessionId, modelId, promptLength: prompt.length });

  try {
    // 1. Create session (project dir, git init, etc.). Headless builds get
    //    the same prompt-based scaffold routing as Easy Mode — without this,
    //    every API build lands on the generic default (a game prompt would
    //    miss the game scaffold entirely).
    const { resolveScaffoldFromQA } = await import('../services/scaffoldResolver.js');
    const resolved = await resolveScaffoldFromQA(prompt.trim());
    const { entry: session, project } = await createSession({
      sessionId,
      userId: agentUserId,
      modelId,
      prompt: prompt.trim(),
      scaffoldId: resolved.scaffoldId,
    });

    // 1b. Provision TrailBase backend if needed (headless path — no plan, regex fallback)
    const needsBackend = session.currentPlan ? planNeedsBackend(session.currentPlan) : detectBackendNeeds(prompt);
    if (needsBackend && !(await ensureBackendCapability())) {
      log.info('Backend provisioning skipped because the app backend is unavailable', { sessionId });
    } else if (needsBackend) {
      try {
        const backend = await provisionBackend(project.id);
        session.backendUrl = backend.publicUrl;
        log.info('Backend provisioned for agent build', { sessionId, url: backend.publicUrl });
      } catch (err) {
        log.warn('Backend provisioning failed, continuing without', { error: err.message });
      }
    }

    // 2. Write AGENTS.md
    await writeAgentsMd(session);

    // 3. Create event collector for the synchronous REST response
    const eventSink = createCollectingBuildEventSink();

    // 4. Build the prompt and run
    const buildPrompt = buildHeadlessPrompt(inlined.prompt);
    const keyBudget = bindKeyBudgetToBuild(session, keyReservation);
    try {
      await runBuildTurn(buildPrompt, session, eventSink);
    } finally {
      releaseKeyBudget(session, keyBudget);
    }

    // 5. Collect results from events
    const files = [];
    let summary = '';
    let error = null;
    let timeline = null;

    for (const evt of eventSink.events) {
      if (evt.type === 'file-created' || evt.type === 'file-updated') {
        const name = evt.filePath || evt.fileName || '';
        if (name && !files.includes(name)) files.push(name);
      }
      if (evt.type === 'completion' && evt.summary) {
        summary = evt.summary;
      }
      if (evt.type === 'error') {
        error = evt.message;
      }
      if (evt.type === 'build-timeline') {
        timeline = evt.phases || null;
      }
    }
    // The completion event carries the generic line; the summarizer writes
    // its sentence after done. Give it a few seconds before answering.
    summary = (await awaitPostDoneSummary(session)) || summary;

    // 6. Persist session + bind the project to the calling key so ONLY that
    //    key can later export the source (prevents cross-key/cross-user leaks).
    persistSession(sessionId);
    await writeAgentOwner(session.projectDir, req.agentKeyId);

    const buildTimeMs = Date.now() - start;
    log.info('Agent build complete', { sessionId, projectId: project.id, files: files.length, buildTimeMs });

    // 7. Return result. `url` and `downloadUrl` are the original contract
    // (published in /api/agent/schema); previewUrl is the link that works
    // outside a browser session, minted only for the owning dashboard key.
    const outcome = session.lastBuildOutcome || null;
    const handoff = req.apiKeyUserId
      ? buildHandoff(
        { userId: req.apiKeyUserId, apiKey: { scopes: req.apiKeyScopes || [] } },
        { projectId: project.id, ownerUserId: project.userId || session.userId, outcome },
      )
      : { ...buildHandoff(null, { projectId: project.id, outcome }), workspaceUrl: null };
    const sourceUrl = getExportUrl(project.id);
    res.json({
      projectId: project.id,
      status: outcome?.status || 'completed',
      previewUrl: handoff.previewUrl,
      previewExpiresAt: handoff.previewExpiresAt,
      workspaceUrl: handoff.workspaceUrl,
      sourceUrl,
      failure: handoff.failure,
      url: getPreviewUrl(project.id),
      downloadUrl: sourceUrl,
      files,
      summary: summary || `Built ${files.length} file(s)`,
      model: modelId,
      buildTimeMs,
      ...(timeline ? { timeline } : {}),
      ...(error ? { warning: error } : {}),
    });
  } catch (err) {
    log.error('Agent build failed', { sessionId, error: err.message });
    captureError(err, {
      session_id: sessionId,
      model: modelId,
      route: 'agent_build_headless',
    });
    res.status(500).json({ error: `Build failed: ${err.message}` });
  } finally {
    // Every exit, including setup failures before the build ran.
    releaseKeyBudget(null, keyReservation);
  }
});

/**
 * GET /api/agent/projects/:projectId/export
 *
 * Download the project's source as a zip. Scoped to the key that built it
 * (404 otherwise). Excludes node_modules/build output and secret files.
 */
router.get('/agent/projects/:projectId/export', authMiddleware, async (req, res) => {
  const project = await ownedProjectOr404(req, res);
  if (!project) return;
  try {
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${project.fullName || project.id}.zip"`);
    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('error', (err) => {
      log.error('agent export archive error', { projectId: req.params.projectId, error: err.message });
      if (!res.headersSent) res.status(500).json({ error: err.message });
      else res.destroy(err);
    });
    archive.pipe(res);
    await appendProjectSource(archive, project.path);
    await archive.finalize();
  } catch (err) {
    log.error('agent export failed', { projectId: req.params.projectId, error: err.message });
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/agent/projects/:projectId/files
 *
 * List the project's files (paths + byte sizes). Scoped to the key that built
 * it. Handy for agents that want to inspect before downloading the full zip.
 */
router.get('/agent/projects/:projectId/files', authMiddleware, async (req, res) => {
  const project = await ownedProjectOr404(req, res);
  if (!project) return;
  try {
    const skipDir = new Set(['node_modules', '.next', '.cache', 'coverage', '.git', '.codebase']);
    const out = [];
    async function walk(dir, rel) {
      for (const e of await fs.readdir(dir, { withFileTypes: true })) {
        if (e.isDirectory() && skipDir.has(e.name)) continue;
        if (e.name === OWNER_FILE || e.name === '.codebase-metadata.json' || e.name.startsWith('.env')) continue;
        const abs = path.join(dir, e.name);
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(abs, r);
        else {
          const st = await fs.stat(abs).catch(() => null);
          out.push({ path: r, bytes: st ? st.size : 0 });
        }
      }
    }
    await walk(project.path, '');
    out.sort((a, b) => a.path.localeCompare(b.path));
    res.json({ projectId: project.id, count: out.length, files: out });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/agent/status
 *
 * Health check for the agent API.
 */
router.get('/agent/status', (req, res) => {
  res.json({
    status: 'ok',
    authRequired: AGENT_API_KEYS.size > 0,
    defaultModel: DEFAULT_MODEL,
    timestamp: new Date().toISOString(),
  });
});

/**
 * GET /api/agent/schema
 *
 * Returns tool/function definition for agent frameworks.
 * Agent frameworks can fetch this to auto-register Codebase as a tool.
 */
router.get('/agent/schema', (req, res) => {
  const publicHost = process.env.PUBLIC_BACKEND_HOST || 'localhost';
  const PORT = process.env.PORT || 3001;
  const isHttps = process.env.NODE_ENV === 'production' || publicHost !== 'localhost';
  const protocol = isHttps ? 'https' : 'http';
  const baseUrl = process.env.NODE_ENV === 'production'
    ? `${protocol}://${publicHost}`
    : `${protocol}://${publicHost}:${PORT}`;

  res.json({
    name: 'codebase_build',
    description: 'Build and deploy a web application from a text description. Returns a live preview URL. Use this when a user wants a website, web app, landing page, dashboard, portfolio, or any browser-based project built and deployed instantly.',
    version: '1.0.0',
    endpoint: `${baseUrl}/api/agent/build`,
    method: 'POST',
    auth: {
      type: 'bearer',
      header: 'Authorization',
      required: AGENT_API_KEYS.size > 0,
    },
    idempotency: {
      header: 'Idempotency-Key',
      description: 'Optional, 1-255 visible ASCII characters, scoped to your API key\'s account. '
        + 'Repeating a request with the same key within 24 hours returns the original successful response '
        + '(with header Idempotent-Replayed: true) instead of starting another build. '
        + 'Reusing a key with a different body returns 409 idempotency_key_reused; '
        + 'repeating it while the first build is still running returns 409 idempotency_request_in_progress with Retry-After. '
        + 'Failed requests are not stored, so the same key can be retried.',
    },
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description: 'Detailed description of what to build. The more specific you are about layout, colors, features, and content, the better the result. Examples: "Build a portfolio site for a photographer with a dark theme and lightbox gallery" or "Create a SaaS landing page with pricing table, feature cards, and hero section".',
        },
        model: {
          type: 'string',
          description: `AI model to use. Default: ${DEFAULT_MODEL}. Use "MiniMax-M3", "qwen3-coder-plus", or "kimi-k2.7-code" for harder coding tasks.`,
          // Enum kept in sync with the user-selectable subset in
          // backend/providers/registry.js. Keep this curated; do not include
          // hidden fallback/glue providers or temporarily unfunded providers.
          enum: [
            'd4f',
            'MiniMax-M3',
            'MiniMax-M2.7-highspeed',
            'glm-5.2',
            'qwen3-coder-plus',
            'qwen3-coder-480b-a35b-instruct',
            'kimi-k2.7-code',
            'kimi-k2.7-code-highspeed',
            'mimo-v2.5-pro',
          ],
          default: DEFAULT_MODEL,
        },
        userId: {
          type: 'string',
          description: 'Optional end-user identifier for project organization.',
        },
        attachments: {
          type: 'array',
          description: 'Optional text context/spec files (e.g. a spec.md). Each is inlined into the build as untrusted reference material. Max 5 files, 200,000 chars total.',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'File name, e.g. "spec.md"' },
              content: { type: 'string', description: 'The file text content' },
            },
            required: ['content'],
          },
        },
      },
      required: ['prompt'],
    },
    response: {
      type: 'object',
      properties: {
        projectId: { type: 'string', description: 'Unique project identifier' },
        status: { type: 'string', enum: ['completed', 'failed', 'cancelled', 'rejected'], description: 'How the build ended' },
        previewUrl: { type: ['string', 'null'], description: 'Live preview link to give your human. Carries a short-lived access token: open it before previewExpiresAt. Only for a dashboard key with builds:read on its own project.' },
        previewExpiresAt: { type: ['number', 'null'], description: 'Epoch ms after which previewUrl must be re-fetched (GET /api/v1/projects/{projectId})' },
        workspaceUrl: { type: ['string', 'null'], description: 'The project in the Codebase workspace, for the key owner (dashboard keys only)' },
        sourceUrl: { type: 'string', description: 'Zip download of the project source (GET with your Bearer key). Only the key that built the project can download it.' },
        failure: {
          type: ['object', 'null'],
          description: 'Why the build did not succeed: { code, message, retryable, detail? }. Null on success.',
        },
        url: { type: 'string', description: 'Deprecated: same-origin preview path that only loads for a signed-in owner. Use previewUrl.' },
        downloadUrl: { type: 'string', description: 'Deprecated alias of sourceUrl.' },
        files: { type: 'array', items: { type: 'string' }, description: 'Files created' },
        summary: { type: 'string', description: 'Human-readable build summary' },
        model: { type: 'string', description: 'Model used' },
        buildTimeMs: { type: 'number', description: 'Build duration in ms' },
        warning: { type: 'string', description: 'Non-fatal error (optional)' },
      },
    },
    related_endpoints: {
      export: { method: 'GET', path: '/api/agent/projects/{projectId}/export', description: 'Download project source as a zip. Bearer auth; scoped to the building key.' },
      files: { method: 'GET', path: '/api/agent/projects/{projectId}/files', description: 'List project files (paths + byte sizes). Bearer auth; scoped to the building key.' },
    },
    timing: {
      typical: '20-60 seconds',
      timeout_recommendation: '120 seconds',
    },
  });
});

export default router;
