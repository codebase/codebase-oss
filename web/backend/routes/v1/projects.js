/**
 * @openapi
 * /api/v1/projects:
 *   post:
 *     summary: Create a project shell
 *     description: Creates a project and backing session without starting a build.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [prompt]
 *             properties:
 *               prompt: { type: string, description: Seed prompt used to initialize the project workspace }
 *               model: { type: string, description: 'LLM model for the backing session (default: auto)' }
 *     responses:
 *       201:
 *         description: Project created
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessionId: { type: string }
 *                 projectId: { type: string }
 *                 status: { type: string, enum: [created] }
 *                 model: { type: string }
 *                 workspaceUrl: { type: string, description: 'The project in the Codebase workspace' }
 *                 sourceUrl: { type: string, description: 'Zip of the project source (GET with X-API-Key, projects:read)' }
 *                 project:
 *                   type: object
 *                   properties:
 *                     id: { type: string }
 *                     uuid: { type: string }
 *                     name: { type: string }
 *                     displayName: { type: string }
 *                     visibility: { type: string, enum: [private, unlisted, public] }
 *                     createdAt: { type: string, format: date-time }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:write scope
 *       500:
 *         description: Internal server error
 *   get:
 *     summary: List user projects
 *     description: Returns all projects owned by the authenticated user.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     responses:
 *       200:
 *         description: Project list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 projects:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       id: { type: string }
 *                       name: { type: string }
 *                       createdAt: { type: string, format: date-time }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       500:
 *         description: Internal server error
 *
 * /api/v1/projects/{id}:
 *   patch:
 *     summary: Update project metadata
 *     description: Renames the project and updates visibility, scaffold selection, and stored metadata/settings.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name: { type: string, description: Project display name }
 *               displayName: { type: string, description: Alias for name }
 *               visibility:
 *                 type: string
 *                 enum: [private, unlisted, public]
 *                 description: 'Public and unlisted open the preview to anyone with the link, so they also need deploys:write'
 *               scaffoldId: { type: string, description: 'One of the scaffold ids in the registry; the enum is filled from the manifests when the spec is built' }
 *               metadata:
 *                 type: object
 *                 additionalProperties: true
 *               settings:
 *                 type: object
 *                 additionalProperties: true
 *     responses:
 *       200:
 *         description: Updated project
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 convexSynced: { type: boolean }
 *                 project: { type: object }
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:write, or deploys:write when setting visibility to public or unlisted (code publish-scope-required)
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *   get:
 *     summary: Get project details
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: >
 *           Project details, plus the preview, workspace and source links to
 *           hand to a human and the last build's failure (if any). previewUrl
 *           needs builds:read in addition to projects:read.
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - type: object
 *                   properties:
 *                     project: { type: object }
 *                 - $ref: '#/components/schemas/BuildHandoff'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 *
 * /api/v1/projects/{id}/export:
 *   get:
 *     summary: Download project source archive
 *     description: Streams a ZIP archive of project source files for CLI, desktop, and mobile clients.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: ZIP archive
 *         content:
 *           application/zip:
 *             schema:
 *               type: string
 *               format: binary
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 *
 * /api/v1/projects/{id}/files:
 *   get:
 *     summary: List project files
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: path
 *         schema: { type: string, default: '.' }
 *         description: Subdirectory to list
 *     responses:
 *       200:
 *         description: File listing
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 files: { type: array, items: { type: object, properties: { name: { type: string }, type: { type: string, enum: [file, directory] }, size: { type: integer } } } }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       500:
 *         description: Internal server error
 *   post:
 *     summary: Create a project text file
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [path, content]
 *             properties:
 *               path: { type: string, description: Relative file path to create }
 *               content: { type: string, description: UTF-8 text content }
 *               overwrite: { type: boolean, default: false }
 *     responses:
 *       201:
 *         description: File created
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — path traversal denied or missing projects:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         description: File already exists
 *       413:
 *         description: File too large (max 10 MB)
 *       415:
 *         description: Binary file type not supported via text API
 *
 * /api/v1/projects/{id}/files/{filepath}:
 *   get:
 *     summary: Read a project file
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: filepath
 *         required: true
 *         schema: { type: string }
 *         description: Relative file path (e.g. src/App.tsx)
 *     responses:
 *       200:
 *         description: File content
 *         content:
 *           text/plain:
 *             schema: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — path traversal denied or missing scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       413:
 *         description: File too large (max 10 MB)
 *       415:
 *         description: Binary file type not supported via text API
 *       500:
 *         description: Internal server error
 *   put:
 *     summary: Write or replace a project text file
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: filepath
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [content]
 *             properties:
 *               content: { type: string, description: UTF-8 text content }
 *     responses:
 *       200:
 *         description: File written
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — path traversal denied or missing projects:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       413:
 *         description: File too large (max 10 MB)
 *       415:
 *         description: Binary file type not supported via text API
 *   delete:
 *     summary: Delete a project file or directory
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: path
 *         name: filepath
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: File deleted
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — path traversal denied or missing projects:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *
 * /api/v1/projects/{id}/files/rename:
 *   patch:
 *     summary: Rename or move a project file
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [oldPath, newPath]
 *             properties:
 *               oldPath: { type: string }
 *               newPath: { type: string }
 *               overwrite: { type: boolean, default: false }
 *     responses:
 *       200:
 *         description: File renamed
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — path traversal denied or missing projects:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       409:
 *         description: Target already exists
 */
import { hasGitSegment } from '../../lib/projectFileAccess.js';
import { Router } from 'express';
import { FILE_MAX_BYTES, PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX, BINARY_EXTENSIONS, PROMPT_MAX_CHARS } from '../../constants/api.js';
import { projectService, projectTypeForScaffold } from '../../services/projectService.js';
import { allScaffolds, isScaffoldId } from '../../services/scaffoldRegistry.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { createLogger } from '../../lib/logger.js';
import { convexMutation, convexQuery, convexQueryAs } from '../../lib/convexClient.js';
import { createSession, getSession } from '../../agent/sessionManager.js';
import { readRecentEvents } from '../../agent/sessionEventLog.js';
import { DEFAULT_MODEL } from '../../providers/registry.js';
import * as gitService from '../../services/gitService.js';
import fs from 'fs/promises';
import path from 'path';
import { randomUUID } from 'crypto';
import archiver from 'archiver';
import { buildHandoff, sourceUrlFor, workspaceUrlFor } from '../../lib/agentHandoff.js';
import { buildProgressOf, qaReadyOf } from '../../agent/buildRun.js';

const log = createLogger('V1Projects');

const router = Router();
const VALID_PROJECT_VISIBILITIES = new Set(['private', 'unlisted', 'public']);
// Visibilities that open the project's preview to anyone (lib/previewAccess.js).
const OPEN_VISIBILITIES = new Set(['unlisted', 'public']);
const RESERVED_METADATA_KEYS = new Set(['settings', 'scaffoldId', 'type', 'projectType']);
const EXPORT_SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'dist', 'out', '.codebase']);
const EXPORT_SKIP_FILES = new Set(['AGENTS.md']);

// Lazy-load generated Convex API. Mirrors the pattern in adminDashboard.js
// so the backend boots cleanly even when convex/_generated has not been
// produced yet (fresh clones, CI without a deployed Convex backend).
let _convexRefs = null;
async function getConvexRefs() {
  if (_convexRefs) return _convexRefs;
  try {
    const mod = await import('../../../convex/_generated/api.js');
    _convexRefs = { api: mod.api ?? null, internal: mod.internal ?? null };
  } catch {
    _convexRefs = { api: null, internal: null };
  }
  return _convexRefs;
}

async function getConvexApi() {
  return (await getConvexRefs()).api;
}

async function getConvexInternal() {
  return (await getConvexRefs()).internal;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function normalizeProjectPatch(body) {
  if (!isPlainObject(body)) {
    return { error: 'request body must be an object' };
  }

  const next = {};
  const rawName = body.name ?? body.displayName;
  if (rawName !== undefined) {
    if (typeof rawName !== 'string') return { error: 'name must be a string' };
    const trimmed = rawName.trim();
    if (!trimmed) return { error: 'name must not be empty' };
    next.name = trimmed;
  }

  if (body.visibility !== undefined) {
    if (typeof body.visibility !== 'string' || !VALID_PROJECT_VISIBILITIES.has(body.visibility)) {
      return { error: 'visibility must be one of private, unlisted, or public' };
    }
    next.visibility = body.visibility;
  }

  const rawScaffoldId = body.scaffoldId ?? body.scaffold;
  if (rawScaffoldId !== undefined) {
    if (!isScaffoldId(rawScaffoldId)) {
      return { error: `scaffoldId must be one of ${allScaffolds().map((s) => s.id).join(', ')}` };
    }
    next.scaffoldId = rawScaffoldId;
  }

  if (body.metadata !== undefined) {
    if (!isPlainObject(body.metadata)) return { error: 'metadata must be an object' };
    const reserved = Object.keys(body.metadata).find((key) => RESERVED_METADATA_KEYS.has(key));
    if (reserved) {
      return { error: `metadata.${reserved} must be sent via a top-level field` };
    }
    next.metadata = body.metadata;
  }

  if (body.settings !== undefined) {
    if (!isPlainObject(body.settings)) return { error: 'settings must be an object' };
    next.settings = body.settings;
  }

  if (Object.keys(next).length === 0) {
    return { error: 'at least one supported field is required' };
  }

  return { value: next };
}

function cacheUpdatedProject(project, lookupId) {
  for (const key of new Set([lookupId, project.id, project.uuid, project.sessionId].filter(Boolean))) {
    projectService.projectsMetadata.set(key, project);
  }
}

function projectRoot(project) {
  return project.path || project.projectDir;
}

function isInsideRoot(root, candidate) {
  return candidate === root || candidate.startsWith(root + path.sep);
}

async function resolveExistingProjectPath(project, relativePath) {
  // .git/ holds config that makes host-side git run commands; never touch it.
  if (hasGitSegment(relativePath)) {
    return { error: { status: 403, message: '.git is not accessible' } };
  }
  const root = await fs.realpath(projectRoot(project));
  const target = path.resolve(root, relativePath);
  if (!isInsideRoot(root, target) || target === root) {
    return { error: { status: 403, message: 'Path traversal denied' } };
  }

  try {
    const realTarget = await fs.realpath(target);
    if (!isInsideRoot(root, realTarget)) {
      return { error: { status: 403, message: 'Path traversal denied' } };
    }
    return { root, target, realTarget };
  } catch (err) {
    if (err.code === 'ENOENT') return { error: { status: 404, message: 'File not found' } };
    throw err;
  }
}

async function resolveWritableProjectPath(project, relativePath) {
  // .git/ holds config that makes host-side git run commands; never touch it.
  if (hasGitSegment(relativePath)) {
    return { error: { status: 403, message: '.git is not accessible' } };
  }
  const root = await fs.realpath(projectRoot(project));
  const target = path.resolve(root, relativePath);
  if (!isInsideRoot(root, target) || target === root) {
    return { error: { status: 403, message: 'Path traversal denied' } };
  }

  const parent = path.dirname(target);
  let realParent;
  try {
    realParent = await fs.realpath(parent);
  } catch (err) {
    if (err.code === 'ENOENT') return { error: { status: 404, message: 'Parent directory not found' } };
    throw err;
  }
  if (!isInsideRoot(root, realParent)) {
    return { error: { status: 403, message: 'Path traversal denied' } };
  }
  // If the target already exists (e.g. a symlink planted by the build agent),
  // resolve it too — an overwrite would otherwise follow a link that escapes
  // the project. A missing target (ENOENT) is the normal new-file case.
  try {
    const realTarget = await fs.realpath(target);
    if (!isInsideRoot(root, realTarget)) {
      return { error: { status: 403, message: 'Path traversal denied' } };
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return { root, target, realParent };
}

function validateTextFilePayload(filepath, content) {
  if (typeof filepath !== 'string' || !filepath.trim()) {
    return { error: { status: 400, message: 'path must be a non-empty string' } };
  }
  if (typeof content !== 'string') {
    return { error: { status: 400, message: 'content must be a string' } };
  }
  const ext = path.extname(filepath).toLowerCase();
  if (BINARY_EXTENSIONS.has(ext)) {
    return { error: { status: 415, message: `Binary file type (${ext}) not supported via text API. Use a download endpoint.` } };
  }
  const bytes = Buffer.byteLength(content, 'utf8');
  if (bytes > FILE_MAX_BYTES) {
    return { error: { status: 413, message: 'File too large (max 10 MB)' } };
  }
  return { bytes };
}

function sendPathError(res, error) {
  return res.status(error.status).json({ error: error.message });
}

async function collectExportFiles(root, dir = root, rel = '') {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || EXPORT_SKIP_FILES.has(entry.name)) continue;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory() && EXPORT_SKIP_DIRS.has(entry.name)) continue;

    const full = path.join(dir, entry.name);
    const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await collectExportFiles(root, full, nextRel));
      continue;
    }
    if (entry.isFile()) {
      const real = await fs.realpath(full);
      if (isInsideRoot(root, real)) files.push({ full, rel: nextRel });
    }
  }
  return files;
}

function safeArchiveName(project) {
  const base = String(project.name || project.displayName || project.id || 'project')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'project';
}

/**
 * Compose the diagnostics payload for a project. Pulled out of the route
 * handler so it can be unit-tested with injected fakes for projectService,
 * getSession, the Convex client, and the event-log reader.
 *
 * @param {string} projectId
 * @param {{
 *   projectService: { getProject(id: string): Promise<object|null> },
 *   getSession: (sessionId: string) => object|null,
 *   convexQuery: (...args: unknown[]) => Promise<unknown>,
 *   getConvexApi: () => Promise<object|null>,
 *   readRecentEvents?: (sessionId: string, opts?: { tail?: number }) => Promise<Array<{ t: number, type: string, payload: unknown }>>,
 * }} deps
 * @returns {Promise<{ status: number, body: object }>}
 */
export async function buildProjectDiagnostics(projectId, deps) {
  const project = await deps.projectService.getProject(projectId);
  if (!project) return { status: 404, body: { error: 'Project not found' } };

  // ── In-memory session: present only while a build is currently live ──
  let session = null;
  if (project.sessionId) {
    const s = deps.getSession(project.sessionId);
    if (s) {
      session = {
        sessionId: s.sessionId,
        model: s.model || null,
        isGenerating: !!s.isGenerating,
        // qaReady is undefined until the validator has run. Surface that
        // explicitly so a stuck-on-undefined doesn't read as "ready".
        qaReady: typeof qaReadyOf(s) === 'boolean' ? qaReadyOf(s) : null,
        serverPort: s.devServerPort || null,
        buildProgress: buildProgressOf(s) || null,
        lastFailure: s.lastBuildFailure || null,
        // Delivered-with-notes builds carry their unresolved findings here;
        // a runtime error among them also sets lastFailure.
        qualityNotes: s.qualityNotes || null,
      };
    }
  }

  // ── Convex previewState: best-effort. Returns null if Convex is offline,
  // the project record is missing, or the optional column is unset.
  let previewState = null;
  try {
    // Trusted admin-keyed read: projects.get is the viewer-facing query and
    // redacts for non-owners, so diagnostics uses the internal full-row variant.
    const api = await deps.getConvexInternal();
    if (api?.projects?.getInternal) {
      const convexProject = await deps.convexQuery(api.projects.getInternal, { projectId });
      if (convexProject?.previewState) previewState = convexProject.previewState;
    }
  } catch (err) {
    log.debug('diagnostics: previewState lookup failed', { error: err.message });
  }

  // ── Recent WS events from the per-session JSONL log (P0-1). Persists
  // across backend restart, so a build that ended an hour ago can still
  // be post-mortem'd. tail=200 keeps the payload bounded.
  let recentEvents = [];
  if (project.sessionId && deps.readRecentEvents) {
    try {
      recentEvents = await deps.readRecentEvents(project.sessionId, { tail: 200 });
    } catch (err) {
      log.debug('diagnostics: event-log read failed', { error: err.message });
    }
  }

  return {
    status: 200,
    body: {
      project: {
        id: project.id,
        name: project.name || null,
        scaffold: project.scaffoldId || null,
        projectType: project.projectType || null,
        path: project.path || null,
        sessionId: project.sessionId || null,
        createdAt: project.createdAt || null,
      },
      session,
      previewState,
      recentEvents,
    },
  };
}

router.post('/api/v1/projects', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  const { prompt, model } = req.body || {};
  if (!prompt) return res.status(400).json({ error: 'prompt is required' });
  if (typeof prompt !== 'string') return res.status(400).json({ error: 'prompt must be a string' });

  const normalizedPrompt = prompt.trim();
  if (!normalizedPrompt) return res.status(400).json({ error: 'prompt must not be empty' });
  if (normalizedPrompt.length > PROMPT_MAX_CHARS) {
    return res.status(400).json({ error: 'prompt must be ≤50,000 characters' });
  }
  if (model !== undefined && typeof model !== 'string') {
    return res.status(400).json({ error: 'model must be a string' });
  }

  try {
    const sessionId = randomUUID();
    const { entry, project } = await createSession({
      sessionId,
      userId: req.userId,
      modelId: model?.trim() || DEFAULT_MODEL,
      prompt: normalizedPrompt,
    });

    res.status(201).json({
      sessionId: entry.sessionId,
      projectId: project.id,
      status: 'created',
      model: entry.model || model || DEFAULT_MODEL,
      workspaceUrl: workspaceUrlFor(project.id),
      sourceUrl: sourceUrlFor(project.id),
      project: {
        id: project.id,
        uuid: project.uuid,
        name: project.name || null,
        displayName: project.displayName || null,
        visibility: project.visibility || 'private',
        createdAt: project.createdAt || null,
      },
    });
  } catch (err) {
    log.warn('v1.create_project failed', { error: err.message });
    res.status(500).json({ error: 'Failed to create project' });
  }
});

router.get('/api/v1/projects', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const all = await projectService.listProjects(req.userId);
    const limit = Math.min(parseInt(req.query.limit) || PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX);
    const offset = parseInt(req.query.offset) || 0;
    const projects = all.slice(offset, offset + limit);
    res.json({ projects, total: all.length, limit, offset });
  } catch (err) {
    log.warn('v1.list_projects failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list projects' });
  }
});

// Ownership helper — admin scope bypasses; otherwise reject if the
// project's userId doesn't match the caller. 404 not 403 so we don't
// leak which projectIds exist for which users.
function projectBelongsToCaller(project, req) {
  if (!project) return false;
  const callerScopes = req.apiKey?.scopes || [];
  if (callerScopes.includes('admin:*')) return true;
  return project.userId === req.userId;
}

function callerMayPublish(req) {
  const callerScopes = req.apiKey?.scopes || [];
  return callerScopes.includes('admin:*') || callerScopes.includes('deploys:write');
}

router.get('/api/v1/projects/:id', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });
    const session = project.sessionId ? getSession(project.sessionId) : null;
    const outcome = session?.projectId === project.id ? session.lastBuildOutcome : null;
    res.json({
      project,
      ...buildHandoff(req, { projectId: project.id, ownerUserId: project.userId, outcome }),
    });
  } catch (err) {
    log.warn('v1.get_project failed', { error: err.message });
    res.status(500).json({ error: 'Failed to get project' });
  }
});

router.patch('/api/v1/projects/:id', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const normalized = normalizeProjectPatch(req.body);
    if (normalized.error) return res.status(400).json({ error: normalized.error });

    const patch = normalized.value;
    // Public and unlisted projects serve their preview to anyone with the
    // link, so opening one is publishing: it needs the same scope as a deploy.
    if (OPEN_VISIBILITIES.has(patch.visibility) && !callerMayPublish(req)) {
      return res.status(403).json({
        error: 'Making a project public or unlisted needs the deploys:write scope',
        code: 'publish-scope-required',
        required: ['deploys:write'],
      });
    }

    const metadata = isPlainObject(project.metadata) ? { ...project.metadata } : {};
    if (patch.metadata) Object.assign(metadata, patch.metadata);

    if (patch.settings) {
      const existingSettings = isPlainObject(metadata.settings) ? metadata.settings : {};
      metadata.settings = { ...existingSettings, ...patch.settings };
    }

    const nextProject = {
      ...project,
      updatedAt: new Date().toISOString(),
      metadata,
    };

    if (patch.name !== undefined) {
      nextProject.name = patch.name;
      nextProject.displayName = patch.name;
    }

    if (patch.visibility !== undefined) {
      nextProject.visibility = patch.visibility;
    }

    if (patch.scaffoldId !== undefined) {
      nextProject.scaffoldId = patch.scaffoldId;
      nextProject.metadata.scaffoldId = patch.scaffoldId;
      const derivedType = projectTypeForScaffold(patch.scaffoldId);
      if (derivedType) {
        nextProject.type = derivedType;
        nextProject.projectType = derivedType;
        nextProject.metadata.type = derivedType;
      }
    }

    await projectService.saveProjectMetadata(nextProject);
    cacheUpdatedProject(nextProject, req.params.id);

    let convexSynced = true;
    try {
      const api = await getConvexApi();
      const internal = await getConvexInternal();

      if (patch.name !== undefined || patch.visibility !== undefined) {
        // projects.update is an internalMutation — only the internal namespace
        // exposes it; api.projects.update resolved to undefined.
        if (internal?.projects?.update) {
          const args = { projectId: nextProject.id };
          if (patch.name !== undefined) args.name = patch.name;
          if (patch.visibility !== undefined) args.visibility = patch.visibility;
          if (project.userId === req.userId) {
            args.userId = req.userId;
          }
          await convexMutation(internal.projects.update, args);
        } else {
          convexSynced = false;
        }
      }

      if (patch.scaffoldId !== undefined) {
        if (internal?.projects?.setScaffoldId) {
          const type = projectTypeForScaffold(patch.scaffoldId);
          await convexMutation(internal.projects.setScaffoldId, {
            projectId: nextProject.id,
            scaffoldId: patch.scaffoldId,
            ...(type ? { type } : {}),
          });
        } else {
          convexSynced = false;
        }
      }
    } catch (err) {
      convexSynced = false;
      log.warn('v1.patch_project convex sync failed', {
        projectId: nextProject.id,
        error: err.message,
      });
    }

    res.json({ project: nextProject, convexSynced });
  } catch (err) {
    log.warn('v1.patch_project failed', { error: err.message });
    res.status(500).json({ error: 'Failed to update project' });
  }
});

/**
 * @openapi
 * /api/v1/projects/{id}/branches:
 *   get:
 *     summary: List project branches
 *     description: Returns all branches in the project repo plus the currently checked out branch.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Branch list
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 * /api/v1/projects/{id}/diff:
 *   get:
 *     summary: Compare two project refs
 *     description: Returns a git diff summary and changed-file list between two refs or branches.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: from
 *         schema: { type: string, default: main }
 *       - in: query
 *         name: to
 *         schema: { type: string, default: HEAD }
 *     responses:
 *       200:
 *         description: Diff summary
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 * /api/v1/projects/{id}/checkout:
 *   post:
 *     summary: Switch active project branch
 *     description: Stashes local changes and checks out an existing branch inside the project repo.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [branch]
 *             properties:
 *               branch: { type: string, description: Existing branch name to check out }
 *     responses:
 *       200:
 *         description: Branch switched
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 * /api/v1/projects/{id}/log:
 *   get:
 *     summary: List project commits
 *     description: Returns recent commits for the current branch or a requested branch.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: branch
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
 *     responses:
 *       200:
 *         description: Commit log
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 * /api/v1/projects/{id}/merge:
 *   post:
 *     summary: Merge a project branch
 *     description: Attempts to merge a source branch into the current branch and reports conflicts when present.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [source]
 *             properties:
 *               source: { type: string, description: Branch name to merge into the current checkout }
 *     responses:
 *       200:
 *         description: Merge result
 *       400:
 *         $ref: '#/components/responses/BadRequest'
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:write scope
 *       404:
 *         $ref: '#/components/responses/NotFound'
 */
router.get('/api/v1/projects/:id/branches', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const root = projectRoot(project);
    const branches = await gitService.listBranches(root);
    const current = await gitService.currentBranch(root);
    for (const branch of branches) branch.isActive = branch.name === current;

    res.json({ branches, current });
  } catch (err) {
    log.warn('v1.list_project_branches failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list branches' });
  }
});

router.get('/api/v1/projects/:id/diff', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const from = typeof req.query.from === 'string' && req.query.from.trim() ? req.query.from.trim() : 'main';
    const to = typeof req.query.to === 'string' && req.query.to.trim() ? req.query.to.trim() : 'HEAD';
    const diff = await gitService.diffBranches(projectRoot(project), from, to);
    res.json(diff);
  } catch (err) {
    log.warn('v1.diff_project_branches failed', { error: err.message });
    res.status(500).json({ error: 'Failed to diff branches' });
  }
});

router.post('/api/v1/projects/:id/checkout', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const branch = typeof req.body?.branch === 'string' ? req.body.branch.trim() : '';
    if (!branch) return res.status(400).json({ error: 'branch is required' });

    const result = await gitService.switchBranch(projectRoot(project), branch);
    if (!result.ok) return res.status(400).json({ error: result.error });

    res.json({ switched: true, branch });
  } catch (err) {
    log.warn('v1.checkout_project_branch failed', { error: err.message });
    res.status(500).json({ error: 'Failed to switch branch' });
  }
});

router.get('/api/v1/projects/:id/log', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const branch = typeof req.query.branch === 'string' && req.query.branch.trim() ? req.query.branch.trim() : undefined;
    const rawLimit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : NaN;
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, rawLimit)) : 20;
    const commits = await gitService.commitLog(projectRoot(project), branch, limit);
    res.json({ commits });
  } catch (err) {
    log.warn('v1.project_commit_log failed', { error: err.message });
    res.status(500).json({ error: 'Failed to read commit log' });
  }
});

router.post('/api/v1/projects/:id/merge', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const source = typeof req.body?.source === 'string' ? req.body.source.trim() : '';
    if (!source) return res.status(400).json({ error: 'source branch is required' });

    const result = await gitService.mergeBranch(projectRoot(project), source);
    res.json(result);
  } catch (err) {
    log.warn('v1.merge_project_branch failed', { error: err.message });
    res.status(500).json({ error: 'Failed to merge branch' });
  }
});

router.get('/api/v1/projects/:id/export', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const root = await fs.realpath(projectRoot(project));
    const files = await collectExportFiles(root);
    const archiveName = `${safeArchiveName(project)}.zip`;

    res.status(200);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${archiveName}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Codebase-Project-Id', project.id || req.params.id);

    const archive = archiver('zip', { zlib: { level: 9 } });
    archive.on('warning', (err) => {
      log.warn('v1.export_project archive warning', { projectId: project.id || req.params.id, error: err.message });
    });
    archive.on('error', (err) => {
      log.warn('v1.export_project archive failed', { projectId: project.id || req.params.id, error: err.message });
      if (!res.headersSent) res.status(500).json({ error: 'Failed to export project' });
      else res.destroy(err);
    });

    archive.pipe(res);
    for (const file of files) {
      archive.file(file.full, { name: file.rel });
    }
    log.info('v1.export_project', {
      projectId: project.id || req.params.id,
      userId: req.userId,
      files: files.length,
    });
    await archive.finalize();
  } catch (err) {
    log.warn('v1.export_project failed', { error: err.message });
    if (!res.headersSent) return res.status(500).json({ error: 'Failed to export project' });
    res.destroy(err);
  }
});

router.get('/api/v1/projects/:id/files', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const subdir = req.query.path || '.';
    if (typeof subdir !== 'string') return res.status(400).json({ error: 'path must be a string' });
    const root = await fs.realpath(projectRoot(project));
    const requestedDir = path.resolve(root, subdir);
    if (!isInsideRoot(root, requestedDir)) return res.status(403).json({ error: 'Path traversal denied' });
    let dir;
    try {
      dir = await fs.realpath(requestedDir);
    } catch (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ error: 'Directory not found' });
      throw err;
    }
    if (!isInsideRoot(root, dir)) return res.status(403).json({ error: 'Path traversal denied' });
    const entries = await fs.readdir(dir, { withFileTypes: true });

    const files = await Promise.all(entries
      .filter(e => !['node_modules', '.git', '.next', 'dist'].includes(e.name))
      .map(async e => {
        const full = path.join(dir, e.name);
        const stat = await fs.stat(full).catch(() => null);
        return {
          name: e.name,
          type: e.isDirectory() ? 'directory' : 'file',
          size: stat?.size || 0,
        };
      }));

    res.json({ files });
  } catch (err) {
    log.warn('v1.list_project_files failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list files' });
  }
});

router.post('/api/v1/projects/:id/files', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const { path: filepath, content, overwrite = false } = req.body || {};
    const validation = validateTextFilePayload(filepath, content);
    if (validation.error) return sendPathError(res, validation.error);

    const resolved = await resolveWritableProjectPath(project, filepath.trim());
    if (resolved.error) return sendPathError(res, resolved.error);

    const exists = await fs.stat(resolved.target).then(() => true).catch((err) => {
      if (err.code === 'ENOENT') return false;
      throw err;
    });
    if (exists && !overwrite) return res.status(409).json({ error: 'File already exists' });

    await fs.writeFile(resolved.target, content, { encoding: 'utf8', flag: overwrite ? 'w' : 'wx' });
    projectService.invalidateIndexCache?.(project.id || req.params.id);
    res.status(exists ? 200 : 201).json({ path: filepath.trim(), bytes: validation.bytes, overwritten: exists });
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'Parent directory not found' });
    if (err.code === 'EEXIST') return res.status(409).json({ error: 'File already exists' });
    log.warn('v1.create_project_file failed', { error: err.message });
    res.status(500).json({ error: 'Failed to create file' });
  }
});

router.get('/api/v1/projects/:id/files/*', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const filepath = req.params[0];
    const resolved = await resolveExistingProjectPath(project, filepath);
    if (resolved.error) return sendPathError(res, resolved.error);

    // Guard: reject files > 10 MB to prevent OOM
    const stat = await fs.stat(resolved.target);
    if (stat.size > FILE_MAX_BYTES) {
      return res.status(413).json({ error: 'File too large (max 10 MB)' });
    }
    // Reject likely-binary extensions
    const ext = path.extname(filepath).toLowerCase();
    if (BINARY_EXTENSIONS.has(ext)) {
      return res.status(415).json({ error: `Binary file type (${ext}) not supported via text API. Use a download endpoint.` });
    }

    const content = await fs.readFile(resolved.target, 'utf-8');
    res.type('text/plain').send(content);
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'File not found' });
    res.status(500).json({ error: 'Failed to read file' });
  }
});

router.put('/api/v1/projects/:id/files/*', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const filepath = req.params[0];
    const { content } = req.body || {};
    const validation = validateTextFilePayload(filepath, content);
    if (validation.error) return sendPathError(res, validation.error);

    const resolved = await resolveWritableProjectPath(project, filepath);
    if (resolved.error) return sendPathError(res, resolved.error);

    await fs.writeFile(resolved.target, content, 'utf8');
    projectService.invalidateIndexCache?.(project.id || req.params.id);
    res.json({ path: filepath, bytes: validation.bytes, overwritten: true });
  } catch (err) {
    log.warn('v1.write_project_file failed', { error: err.message });
    res.status(500).json({ error: 'Failed to write file' });
  }
});

router.delete('/api/v1/projects/:id/files/*', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const filepath = req.params[0];
    const resolved = await resolveExistingProjectPath(project, filepath);
    if (resolved.error) return sendPathError(res, resolved.error);

    const stat = await fs.stat(resolved.target);
    if (stat.isDirectory()) {
      await fs.rm(resolved.target, { recursive: true, force: true });
    } else {
      await fs.unlink(resolved.target);
    }
    projectService.invalidateIndexCache?.(project.id || req.params.id);
    res.json({ deleted: true, path: filepath });
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'File not found' });
    log.warn('v1.delete_project_file failed', { error: err.message });
    res.status(500).json({ error: 'Failed to delete file' });
  }
});

router.patch('/api/v1/projects/:id/files/rename', requireApiKey({ scopes: ['projects:write'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });

    const { oldPath, newPath, overwrite = false } = req.body || {};
    if (typeof oldPath !== 'string' || !oldPath.trim() || typeof newPath !== 'string' || !newPath.trim()) {
      return res.status(400).json({ error: 'oldPath and newPath must be non-empty strings' });
    }
    const targetValidation = validateTextFilePayload(newPath, '');
    if (targetValidation.error && targetValidation.error.status !== 400) {
      return sendPathError(res, targetValidation.error);
    }

    const oldResolved = await resolveExistingProjectPath(project, oldPath.trim());
    if (oldResolved.error) return sendPathError(res, oldResolved.error);
    const newResolved = await resolveWritableProjectPath(project, newPath.trim());
    if (newResolved.error) return sendPathError(res, newResolved.error);

    const targetExists = await fs.stat(newResolved.target).then(() => true).catch((err) => {
      if (err.code === 'ENOENT') return false;
      throw err;
    });
    if (targetExists && !overwrite) return res.status(409).json({ error: 'Target file already exists' });

    await fs.rename(oldResolved.target, newResolved.target);
    projectService.invalidateIndexCache?.(project.id || req.params.id);
    res.json({ renamed: true, oldPath: oldPath.trim(), path: newPath.trim(), overwritten: targetExists });
  } catch (err) {
    if (err.code === 'ENOENT') return res.status(404).json({ error: 'File not found' });
    log.warn('v1.rename_project_file failed', { error: err.message });
    res.status(500).json({ error: 'Failed to rename file' });
  }
});

/**
 * @openapi
 * /api/v1/projects/{id}/diagnostics:
 *   get:
 *     summary: Project diagnostics (live build state + previewState)
 *     description: |
 *       Returns the operational state of a project: in-memory session
 *       (model, isGenerating, qaReady, serverPort, lastBuildFailure,
 *       buildProgress) and the Convex previewState column. Designed for
 *       post-mortem of failed builds without grepping logs.
 *     tags: [Projects]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Diagnostics payload
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       403:
 *         description: Forbidden — missing projects:read scope
 *       404:
 *         description: Project not found
 */
router.get('/api/v1/projects/:id/diagnostics', requireApiKey({ scopes: ['projects:read'] }), async (req, res) => {
  try {
    const project = await projectService.getProject(req.params.id);
    if (!projectBelongsToCaller(project, req)) return res.status(404).json({ error: 'Project not found' });
    const result = await buildProjectDiagnostics(req.params.id, {
      projectService,
      getSession,
      // projectBelongsToCaller() above already gated ownership, and the
      // previewState read targets an internalQuery that an acting-as call
      // cannot reach — so this uses the admin-keyed client.
      convexQuery,
      getConvexApi,
      getConvexInternal,
      readRecentEvents,
    });
    res.status(result.status).json(result.body);
  } catch (err) {
    log.warn('v1.project_diagnostics failed', { error: err.message });
    res.status(500).json({ error: 'Failed to retrieve diagnostics' });
  }
});

export default router;
