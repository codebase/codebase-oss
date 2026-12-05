/**
 * Session Manager — Native Agent Session Management
 *
 * Maps WS sessions to native agent conversations (ConversationManager).
 * Drop-in replacement for codex/threadManager.js — same export names.
 * No Codex SDK dependency.
 */
import { promises as fs } from 'fs';
import { clearBuildEvents } from './buildEventSink.js';
import { dropSessionFileCache } from './fileCache.js';
import path from 'path';
import { ConversationManager } from './conversationManager.js';
import { writeConversationFile, appendToConversationFile, readConversationFile } from './conversationFile.js';
import { stopServer } from '../services/processManager.js';
import { resolveModel, getContextWindow, DEFAULT_MODEL } from '../providers/registry.js';
import { hydrateManagerFromCheckpoint, getGlobalCheckpointStore } from './sessionCheckpoint.js';
import { projectService, projectTypeForScaffold } from '../services/projectService.js';
import { writeMetadata, readMetadata } from '../lib/metadata.js';
import { createSessionShape } from './sessionShape.js';
import { broadcast } from '../ws/protocol.js';
import { createLogger } from '../lib/logger.js';
import {
  storeSession as redisStore,
  removeSession as redisRemove,
  touchSessionRedis,
} from '../lib/sessionStore.js';
import { convexMutation, convexQuery } from '../lib/convexClient.js';

// Lazy-load Convex api to avoid import issues before codegen
let _api = null;
async function getConvexApi() {
  if (!_api) {
    // sessions.touch / sessions.remove are internalMutation, so this resolves
    // the internal namespace — `.api` yielded undefined refs at call time.
    try { _api = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { /* not generated yet */ }
  }
  return _api;
}

const log = createLogger('SessionManager');

export function isAnonymousUserId(userId) {
  return !userId || userId === 'anonymous' || (typeof userId === 'string' && userId.startsWith('anon_'));
}

/**
 * Whether `callerUserId` may (re)attach to a session owned by `ownerUserId`.
 *
 * The sessionId is a bearer token for ANONYMOUS sessions ONLY. A session
 * owned by a real (non-anonymous) user may be reattached only by that same
 * user, or via a QA admin session. This is the single ownership rule shared
 * by the WS in-memory reconnect path (handler.js) and the disk restore path
 * (restoreSession) — both must fail closed identically so a leaked session
 * UUID cannot be used to take over another user's session (H3/F04).
 */
/**
 * Shape a restored session's project row for the in-memory project cache.
 * Kept exported so the restore-owner test can pin the userId/sessionId binding.
 */
export function buildRestoredProjectCacheRecord(entry, project) {
  return {
    ...project,
    id: entry.projectId,
    userId: entry.userId,
    sessionId: entry.sessionId,
  };
}

export function mergeSessionIdentityMetadata(metadata, entry) {
  return {
    ...metadata,
    uuid: entry.projectUuid || metadata.uuid || null,
    name: entry.appName || metadata.name || null,
    ...(entry.anonBinding ? { anonBinding: entry.anonBinding } : {}),
  };
}

/**
 * Anonymous sessions are bound to the browser that created them through
 * `anonBinding` — a hash of the server-signed anonymous cookie
 * (lib/anonymousCookie.js). The session UUID alone used to be the bearer
 * token, so anyone who learned it (share link, referer, logs) could attach
 * and drive the build. A bound session now accepts only the same cookie.
 * Sessions persisted before binding existed (no anonBinding) fall back to
 * the browser id that owns them.
 */
export function anonymousBindingAllows({ ownerUserId, callerUserId, ownerBinding = null, callerBinding = null }) {
  if (ownerBinding) return Boolean(callerBinding) && callerBinding === ownerBinding;
  return Boolean(ownerUserId) && ownerUserId === callerUserId;
}

export function canReattachSession(ownerUserId, callerUserId, {
  isQaSession = false,
  claimAnonId = null,
  ownerBinding = null,
  callerBinding = null,
} = {}) {
  if (isQaSession) return true;                 // QA admin override
  if (!ownerUserId) return true;                // unowned (never claimed)
  if (isAnonymousUserId(ownerUserId)) {
    if (isAnonymousUserId(callerUserId)) {
      return anonymousBindingAllows({ ownerUserId, callerUserId, ownerBinding, callerBinding });
    }
    // A signed-in caller presenting the anonymous id that owns the session is
    // the same person after sign-in (product audit B2). The caller must then
    // claimAnonymousSession() so ownership actually moves.
    return isClaimableBy(ownerUserId, callerUserId, claimAnonId, { ownerBinding, callerBinding });
  }
  return ownerUserId === callerUserId;           // same real user reconnecting
}

/**
 * A signed-in caller may claim an anonymous session only by naming its
 * anonymous owner AND, for a bound session, presenting the same signed
 * anonymous cookie — the anon id alone is visible to anyone the browser ever
 * sent it to.
 */
export function isClaimableBy(ownerUserId, callerUserId, claimAnonId, { ownerBinding = null, callerBinding = null } = {}) {
  return Boolean(claimAnonId)
    && ownerUserId === claimAnonId
    && isAnonymousUserId(ownerUserId)
    && !isAnonymousUserId(callerUserId)
    && (!ownerBinding || ownerBinding === callerBinding);
}

/**
 * Move an anonymous session (and its project) to the signed-in user who
 * presented its anonymous id. Convex is the source of truth and enforces the
 * same guard, so a forged claim cannot move anything.
 */
export async function claimAnonymousSession({ sessionId, projectId = null, anonUserId, newUserId, entry = null }) {
  if (!isClaimableBy(anonUserId, newUserId, anonUserId)) return { claimed: false, reason: 'not-claimable' };
  const convexApi = await getConvexApi();
  if (!convexApi) return { claimed: false, reason: 'convex-unavailable' };
  const session = await convexMutation(convexApi.sessions.claimAnonymous, { sessionId, anonUserId, newUserId });
  if (!session?.claimed) return { claimed: false, reason: session?.reason || 'session-refused' };
  if (projectId) {
    await convexMutation(convexApi.projects.claimAnonymous, { projectId, anonUserId, newUserId })
      .catch((err) => log.warn('Project claim failed after session claim', { sessionId, projectId, error: err?.message }));
  }
  if (entry) {
    entry.userId = newUserId;
    entry.lastActivity = Date.now();
  }
  log.info('Anonymous session claimed', { sessionId, projectId, from: anonUserId, to: newUserId });
  return { claimed: true };
}

/** Active sessions: sessionId → SessionEntry */
const sessions = new Map();

/** Prevents duplicate concurrent restoreSession() calls */
const restoreLocks = new Set();

/**
 * Drop the per-session buffers other modules keep keyed by sessionId (build
 * replay events, the file-read cache). Without this they outlived the
 * session forever: up to 500 events and a file cache per session ever run.
 */
function releaseSessionMemory(sessionId) {
  try { clearBuildEvents(sessionId); } catch { /* best effort */ }
  try { dropSessionFileCache(sessionId); } catch { /* best effort */ }
  // A checkpoint outliving its session was hydrated over the fresher
  // CONVERSATION.md on the next restore.
  try {
    Promise.resolve(getGlobalCheckpointStore().clear(sessionId)).catch(() => {});
  } catch { /* best effort */ }
}

/** TTL cleanup: evict sessions idle for >1 hour */
const SESSION_TTL_MS = 60 * 60 * 1000;
const EXPIRY_WARNING_MS = 50 * 60 * 1000;
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;
const CONVEX_TOUCH_MIN_INTERVAL_MS = 30 * 1000;

// Module-level cleanup tick. Kept as a single interval (not per-session)
// because it's bounded work over a small Map. Captured so SIGTERM /
// SIGINT can clear it during graceful shutdown — otherwise the Node
// event loop stays blocked past http.Server.close() until PM2 escalates
// to SIGKILL.
const _cleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of sessions) {
    if (entry.state === 'running' || entry.state === 'waiting_answer') continue;

    const idleMs = now - (entry.lastActivity || 0);

    if (entry.wsClients?.size > 0) {
      if (idleMs > EXPIRY_WARNING_MS && !entry._expiryWarned) {
        entry._expiryWarned = true;
        broadcast(entry.wsClients, 'session-expiring', {
          message: 'Session idle for 50 minutes — will expire in 10 minutes without activity',
          expiresInMs: SESSION_TTL_MS - idleMs,
        });
      }
      continue;
    }

    if (idleMs > SESSION_TTL_MS) {
      log.info('Evicting idle session', { sessionId: id, idleMin: Math.round(idleMs / 60000) });
      entry.currentRun?.abort.controller?.abort();
      if (entry.projectId) stopServer(entry.projectId).catch(err => log.debug('stopServer cleanup failed', { error: err.message }));
      sessions.delete(id);
      releaseSessionMemory(id);
    }
  }
}, CLEANUP_INTERVAL_MS);

// unref() lets the process exit cleanly if nothing else is keeping the
// event loop alive (tests, short-lived scripts importing this module).
// In production the http server and WS clients are the primary holders,
// so this is purely a convenience for graceful-shutdown speed.
_cleanupInterval.unref?.();

/**
 * Create a new session with a ConversationManager.
 *
 * @param {object} opts
 * @param {string} opts.sessionId
 * @param {string} opts.userId
 * @param {string} opts.modelId
 * @param {string} opts.prompt
 * @param {string} [opts.scaffoldId]
 * @param {string|null} [opts.recipe] Base recipe pinned with scaffold-base
 * @returns {Promise<{entry: object, project: object}>}
 */
export async function createSession({ sessionId, userId, modelId, prompt, scaffoldId, recipe = null, anonBinding = null }) {
  const resolved = resolveModel(modelId);
  const providerId = resolved?.provider || 'unknown';
  const model = resolved?.model || { id: modelId };
  const contextWindow = getContextWindow(modelId);

  // Create project directory
  const project = await projectService.createProject(prompt, sessionId, userId, { scaffoldId });
  const projectDir = project.path;

  // Initialize git
  try {
    const { execSync } = await import('child_process');
    execSync('git init', { cwd: projectDir, stdio: 'ignore' });
    execSync('git config user.name "Codebase" && git config user.email "bot@codebase.design"', {
      cwd: projectDir,
      stdio: 'ignore',
    });
  } catch {
    log.warn('git init failed', { projectDir });
  }

  // Ensure internal files are git-ignored
  try {
    const gitignorePath = path.join(projectDir, '.gitignore');
    let existing = '';
    try { existing = await fs.readFile(gitignorePath, 'utf-8'); } catch {}
    const toIgnore = ['.codebase-metadata.json', 'CONVERSATION.md', '.conversation-history/'];
    const missing = toIgnore.filter(f => !existing.includes(f));
    if (missing.length > 0) {
      await fs.appendFile(gitignorePath, (existing && !existing.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
    }
  } catch {
    log.debug('Failed to update .gitignore', { projectDir });
  }

  // Write project metadata to Convex (fire-and-forget)
  const convexApi = await getConvexApi();
  if (convexApi) {
    convexMutation(convexApi.projects.create, {
      projectId: project.id,
      uuid: project.uuid,
      userId,
      sessionId,
      slug: project.name, // kebab-case name derived from prompt
      name: project.name,
      originalPrompt: prompt,
      model: model.id,
      provider: providerId,
      projectDir: projectService.toRelativePath(projectDir),
      type: project.metadata.type || 'static',
    }).catch(err => log.warn('Convex project write failed', { error: err.message }));
  }

  // Q-21: Create the initial chat branch so every chat has its own branch
  const chatBranch = `chat/${sessionId.slice(0, 8)}`;
  try {
    const { createBranch } = await import('../services/gitService.js');
    await createBranch(projectDir, chatBranch);
    log.info('Chat branch created', { sessionId, branch: chatBranch });
  } catch {
    log.debug('Chat branch creation skipped (git not ready)', { sessionId });
  }

  // Write chat record to Convex (fire-and-forget)
  if (convexApi) {
    convexMutation(convexApi.projectChats.create, {
      projectId: project.id,
      chatId: sessionId,
      sessionId,
      title: (prompt || 'New chat').slice(0, 80),
      gitBranch: chatBranch,
    }).catch(err => log.debug('Convex chat write skipped', { error: err.message }));
  }

  // Create ConversationManager — system prompt set at build time (after Q&A + plan)
  const conversation = new ConversationManager({ contextWindow });

  const entry = createSessionShape({
    conversation,
    userId,
    sessionId,
    projectId: project.id,
    projectUuid: project.uuid,
    appName: project.name,
    projectDir,
    provider: providerId,
    model: model.id,
    autoRouting: modelId === 'd4f',
    requestedModel: modelId,
    // Project type: 'static' | 'built-frontend' | 'node-backend' | 'fullstack'
    projectType: project.metadata.type || 'static',
    ...(scaffoldId ? { scaffoldId } : {}),
    ...(recipe ? { recipe } : {}),
    originalPrompt: prompt,
    // Anonymous sessions: bound to the creating browser's signed cookie.
    ...(anonBinding && isAnonymousUserId(userId) ? { anonBinding } : {}),
  });

  sessions.set(sessionId, entry);
  log.info('Session created', { sessionId, model: model.id, projectId: project.id });

  // Put the binding on disk now, not at the next persist, so a restart in
  // between cannot leave a bound session looking like an unbound legacy one.
  if (entry.anonBinding) {
    try {
      const metadata = (await readMetadata(projectDir)) || {};
      await writeMetadata(projectDir, { ...metadata, anonBinding: entry.anonBinding });
    } catch (err) {
      log.warn('Failed to persist anonymous session binding', { sessionId, error: err.message });
    }
  }

  // Persist to Convex sessions table (fire-and-forget)
  if (convexApi) {
    convexMutation(convexApi.sessions.create, {
      sessionId,
      userId,
      projectId: project.id,
      projectDir: projectService.toRelativePath(projectDir),
      model: model.id,
      provider: providerId,
      state: 'idle',
      projectType: project.metadata.type || 'static',
      originalPrompt: prompt,
      name: project.name,
    }).catch(err => log.warn('Convex session create failed', { error: err.message }));
  }

  // Cache in Redis for fast lookup and multi-server awareness
  redisStore(sessionId, entry).catch(() => {});

  return { entry, project };
}

/**
 * Get an existing session.
 */
export function getSession(sessionId) {
  return sessions.get(sessionId) || null;
}

/**
 * Switch model for an existing session.
 * Preserves conversation history — just updates provider/model and context window.
 */
export function switchModel(sessionId, newModelId) {
  const entry = sessions.get(sessionId);
  if (!entry) throw new Error(`Session not found: ${sessionId}`);

  if (entry.state === 'running') {
    throw new Error('Cannot switch model while a build is running');
  }

  const resolved = resolveModel(newModelId);
  const providerId = resolved?.provider || 'unknown';
  const model = resolved?.model || { id: newModelId };

  // Update context window on conversation manager
  entry.conversation.contextWindow = getContextWindow(newModelId);

  entry.provider = providerId;
  entry.model = model.id;
  entry.autoRouting = newModelId === 'd4f';
  entry.requestedModel = newModelId;
  entry.currentRoutingReceipt = null;
  // Preserve waiting_answer/waiting_answers state — model switch during
  // the questions phase should not reset the session state, otherwise
  // the user's next answer gets rejected with "Not waiting for an answer".
  if (entry.state !== 'waiting_answer' && entry.state !== 'waiting_answers') {
    entry.state = 'idle';
  }

  log.info('Model switched', { sessionId, model: model.id });
  return { provider: providerId, model: model.id };
}

/**
 * Destroy a session.
 */
export function destroySession(sessionId) {
  const entry = sessions.get(sessionId);
  if (!entry) return;

  entry.currentRun?.abort.controller?.abort();

  // Stop any running backend server for this project
  if (entry.projectId) {
    stopServer(entry.projectId).catch(err => log.debug('stopServer cleanup failed', { error: err.message }));
  }

  if (entry.wsClients) {
    for (const ws of entry.wsClients) {
      try { ws.close(); } catch { /* ignore */ }
    }
    entry.wsClients.clear();
  }
  entry.wsClientsMeta?.clear();

  sessions.delete(sessionId);
  releaseSessionMemory(sessionId);
  redisRemove(sessionId, entry.userId).catch(() => {});

  // Remove from Convex (fire-and-forget)
  getConvexApi().then(api => {
    if (api) {
      convexMutation(api.sessions.remove, { sessionId, userId: entry.userId }).catch(() => {});
    }
  }).catch(() => {});

  log.info('Session destroyed', { sessionId });
}

/**
 * List all active sessions (for debugging/admin).
 */
export function listSessions() {
  return Array.from(sessions.entries()).map(([id, entry]) => ({
    sessionId: id,
    userId: entry.userId,
    model: entry.model,
    provider: entry.provider,
    state: entry.state,
    projectId: entry.projectId,
  }));
}

/**
 * Persist session state to .codebase-metadata.json on disk.
 * Called at key state transitions (not every event).
 */
export async function persistSession(sessionId) {
  const entry = sessions.get(sessionId);
  if (!entry || !entry.projectDir) return;

  try {
    let metadata = (await readMetadata(entry.projectDir)) || {};
    const derivedProjectType = projectTypeForScaffold(entry.scaffoldId);
    const projectType = derivedProjectType || entry.projectType || 'static';
    if (derivedProjectType && entry.projectType !== derivedProjectType) {
      entry.projectType = derivedProjectType;
    }
    metadata.metadata = {
      ...(metadata.metadata || {}),
      ...(entry.scaffoldId ? { scaffoldId: entry.scaffoldId } : {}),
      type: projectType,
    };

    metadata = mergeSessionIdentityMetadata(metadata, entry);
    Object.assign(metadata, {
      model: entry.model,
      provider: entry.provider,
      ...(entry.scaffoldId ? { scaffoldId: entry.scaffoldId } : {}),
      // The Base recipe survives restarts so follow-ups keep the same intent.
      ...(entry.recipe ? { recipe: entry.recipe } : {}),
      projectType,
      type: projectType,
      sessionState: entry.state,
      qaHistory: entry.qaHistory,
      questionHistory: entry.questionHistory || [],
      originalPrompt: entry.originalPrompt,
      questionCount: entry.questionCount,
      lastQuestion: entry.lastQuestion,
      currentPlan: entry.currentPlan || null,
      followUpHistory: entry.followUpHistory || [],
      chatHistory: entry.chatHistory || [],
      buildCount: entry.buildCount || 0,
      buildLedger: entry.buildLedger || [],
      lastBuildOutcome: entry.lastBuildOutcome || null,
      // Unresolved findings of the last accepted build; follow-ups are not
      // repaired or rolled back for these (repair/qualityBaseline.js).
      qualityBaseline: entry.qualityBaseline || null,
      autoRouting: entry.autoRouting === true,
      requestedModel: entry.requestedModel || entry.model,
      routingReceipts: entry.routingReceipts || [],
      lastUpdated: new Date().toISOString(),
    });

    await writeMetadata(entry.projectDir, metadata);

    // Persist conversation to CONVERSATION.md + Convex messages
    try {
      if (entry.conversation._needsFullRewrite) {
        await writeConversationFile(entry.projectDir, entry.conversation.messages, sessionId);
        entry.conversation._needsFullRewrite = false;
        entry.conversation.markAllPersisted();
      } else {
        const unpersisted = entry.conversation.getUnpersistedMessages();
        if (unpersisted.length > 0) {
          await appendToConversationFile(entry.projectDir, unpersisted, sessionId);
          entry.conversation.markAllPersisted();
        }
      }
    } catch (convErr) {
      log.warn('Failed to persist CONVERSATION.md', { sessionId, error: convErr.message });
    }

    // Update Redis cache with latest state
    redisStore(sessionId, entry).catch(() => {});

    // Write-through to Convex sessions table (fire-and-forget)
    const convexApi = await getConvexApi();
    if (convexApi) {
      entry._lastConvexTouchAt = Date.now();
      convexMutation(convexApi.sessions.update, {
        sessionId,
        userId: entry.userId,
        state: entry.state,
        model: entry.model,
        provider: entry.provider,
        projectType: entry.projectType,
        currentPlan: entry.currentPlan || undefined,
        questionCount: entry.questionCount,
        lastQuestion: entry.lastQuestion || undefined,
        qaHistory: entry.qaHistory,
        questionHistory: entry.questionHistory || [],
        chatHistory: entry.chatHistory || [],
        followUpHistory: entry.followUpHistory || [],
        buildCount: entry.buildCount || 0,
        buildLedger: entry.buildLedger || [],
        published: entry.published,
        buildCompleted: entry.buildCompleted || false,
        name: entry.appName || undefined,
      }).catch(err => log.debug('Convex session update failed', { error: err.message }));

      // Sync file/build counts to the projects table
      if (entry.projectId) {
        const fileCount = await countProjectFiles(entry.projectDir);
        convexMutation(convexApi.projects.update, {
          projectId: entry.projectId,
          userId: entry.userId,
          fileCount,
          buildCount: entry.buildCount || 0,
        }).catch(err => log.debug('Convex project count sync failed', { error: err.message }));
      }
    }

    log.debug('Session persisted', { sessionId });
  } catch (err) {
    log.warn('Failed to persist session', { sessionId, error: err.message });
    if (entry.wsClients?.size > 0) {
      broadcast(entry.wsClients, 'persist-warning', {
        message: `Failed to save session state: ${err.message}`,
      });
    }
  }
}

/** Count user-facing files in a project directory (excludes node_modules, .git, system files). */
async function countProjectFiles(projectDir) {
  if (!projectDir) return 0;
  const SKIP = new Set(['node_modules', '.git', '.codebase', 'dist', '.phrase']);
  const SYSTEM_FILES = new Set(['AGENTS.md', 'plan.md', '.codebase-metadata.json', 'CONVERSATION.md', '.gitignore']);
  let count = 0;
  const walk = async (dir) => {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (SKIP.has(entry.name) || entry.name.startsWith('.conversation-history')) continue;
        if (entry.isDirectory()) {
          await walk(path.join(dir, entry.name));
        } else if (!SYSTEM_FILES.has(entry.name)) {
          count++;
        }
      }
    } catch { /* dir may not exist */ }
  };
  await walk(projectDir);
  return count;
}

/**
 * Restore a session from disk metadata.
 * Creates a fresh ConversationManager (no history — AGENTS.md has full project state).
 *
 * @returns {{ entry, metadata, buildInterrupted } | null}
 */
function anonymousRestoreForbidden() {
  const err = new Error('forbidden');
  err.code = 'FORBIDDEN';
  return err;
}

/**
 * `callerBinding` is the anonBinding of the connection asking (ws/handler.js).
 * Pass it (string or null) whenever a CLIENT is asking; leave it undefined
 * only for trusted server-side restores (the build queue), which act on a
 * session some verified connection already started.
 */
export async function restoreSession(sessionId, userId, { claimAnonId = null, callerBinding = undefined } = {}) {
  const enforceBinding = callerBinding !== undefined;
  if (sessions.has(sessionId)) return null;

  // Prevent duplicate concurrent restores
  if (restoreLocks.has(sessionId)) return null;
  restoreLocks.add(sessionId);

  try {
    // ── Try Convex first (fast path) ─────────────────────────────────
    const convexApi = await getConvexApi();
    if (convexApi) {
      try {
        let convexSession = await convexQuery(convexApi.sessions.get, { sessionId });
        // The binding lives in the project's on-disk metadata; read it before
        // any ownership decision.
        const ownerBinding = convexSession?.projectDir
          ? (await readMetadata(projectService.toAbsolutePath(convexSession.projectDir)).catch(() => null))?.anonBinding || null
          : null;
        const anonymousRestore = isAnonymousUserId(convexSession?.userId) && isAnonymousUserId(userId);
        if (convexSession && anonymousRestore && enforceBinding && !anonymousBindingAllows({
          ownerUserId: convexSession.userId, callerUserId: userId, ownerBinding, callerBinding,
        })) {
          log.warn('restoreSession refused: anonymous caller is not the creating browser', { sessionId });
          throw anonymousRestoreForbidden();
        }
        if (convexSession && isClaimableBy(convexSession.userId, userId, claimAnonId, {
          ownerBinding: enforceBinding ? ownerBinding : null,
          callerBinding,
        })) {
          const claim = await claimAnonymousSession({
            sessionId, projectId: convexSession.projectId || null, anonUserId: convexSession.userId, newUserId: userId,
          });
          if (claim.claimed) convexSession = { ...convexSession, userId };
        }
        if (convexSession && convexSession.userId && convexSession.userId !== userId && !anonymousRestore) {
          // Persisted session belongs to a different user. Without this check,
          // any caller who knows a sessionId could connect with their own
          // userId and the in-memory entry would inherit the *attacker's*
          // userId for downstream charges and ownership decisions. Anonymous
          // project URLs are the exception: the sessionId/project mapping is
          // the durable local token, and the entry below keeps the persisted
          // owner instead of trusting the fresh anonymous browser id.
          log.warn('restoreSession refused: caller does not own session', {
            sessionId, claimedUser: userId, persistedUser: convexSession.userId,
          });
          const err = new Error('forbidden');
          err.code = 'FORBIDDEN';
          throw err;
        }
        if (convexSession && convexSession.projectDir) {
          log.info('Restoring session from Convex', { sessionId });

          // Resolve stored relative path to absolute for runtime I/O
          const resolvedProjectDir = projectService.toAbsolutePath(convexSession.projectDir);
          const diskMetadata = await readMetadata(resolvedProjectDir).catch(() => null);
          const scaffoldId = diskMetadata?.scaffoldId || diskMetadata?.metadata?.scaffoldId || null;
          const projectType = projectTypeForScaffold(scaffoldId)
            || convexSession.projectType
            || diskMetadata?.projectType
            || diskMetadata?.metadata?.type
            || 'static';
          const modelId = convexSession.model || DEFAULT_MODEL;
          const resolved = resolveModel(modelId);
          const providerId = resolved?.provider || 'unknown';
          const model = resolved?.model || { id: modelId };
          const contextWindow = getContextWindow(modelId);

          const conversation = new ConversationManager({ contextWindow });

          // Try disk conversation file for chat history rehydration
          const savedMessages = await readConversationFile(resolvedProjectDir);
          if (savedMessages && savedMessages.length > 0) {
            conversation.importMessages(savedMessages);
            conversation.markAllPersisted();
          }

          const restoredState = convexSession.state === 'running' ? 'idle' : (convexSession.state || 'idle');
          const buildCompleted = Boolean(
            convexSession.buildCompleted
            || diskMetadata?.metadata?.status === 'completed'
            || diskMetadata?.status === 'completed'
          );

          const entry = createSessionShape({
            conversation,
            ...(diskMetadata?.anonBinding ? { anonBinding: diskMetadata.anonBinding } : {}),
            // Trust the persisted owner over the connecting client's claim.
            // F03 already verifies the connecting userId against a JWT, but
            // an anonymous claim that happened to match the sessionId would
            // otherwise overwrite the real owner here.
            userId: convexSession.userId || userId,
            sessionId,
            projectId: convexSession.projectId || null,
            projectUuid: diskMetadata?.uuid || null,
            appName: convexSession.name || diskMetadata?.name || null,
            projectDir: resolvedProjectDir,
            provider: providerId,
            model: model.id,
            autoRouting: convexSession.autoRouting === true || modelId === 'd4f',
            requestedModel: convexSession.requestedModel || modelId,
            routingReceipts: diskMetadata?.routingReceipts || [],
            state: restoredState,
            scaffoldId,
            recipe: diskMetadata?.recipe || null,
            projectType,
            originalPrompt: convexSession.originalPrompt || '',
            qaHistory: convexSession.qaHistory || [],
            questionHistory: convexSession.questionHistory || diskMetadata?.questionHistory || [],
            questionCount: convexSession.questionCount || 0,
            lastQuestion: convexSession.lastQuestion || null,
            currentPlan: convexSession.currentPlan || null,
            followUpHistory: convexSession.followUpHistory || [],
            chatHistory: convexSession.chatHistory || [],
            buildCount: convexSession.buildCount || 0,
            buildLedger: convexSession.buildLedger || [],
            lastBuildOutcome: diskMetadata?.lastBuildOutcome || null,
            qualityBaseline: diskMetadata?.qualityBaseline || null,
            published: convexSession.published || false,
            forkedFrom: convexSession.forkedFrom || null,
            templateTitle: convexSession.templateTitle || null,
            buildCompleted,
          });

          sessions.set(sessionId, entry);
          redisStore(sessionId, entry).catch(() => {});
          if (convexSession.state === 'running') {
            persistSession(sessionId).catch((err) =>
              log.debug('Interrupted Convex session normalization failed', { sessionId, error: err.message }));
          }

          // Register in projectService
          if (entry.projectId && resolvedProjectDir) {
            projectService.projectsMetadata.set(entry.projectId, buildRestoredProjectCacheRecord({
              ...entry, userId: convexSession.userId || diskMetadata?.userId,
            }, {
              id: entry.projectId,
              name: convexSession.name || '',
              fullName: path.basename(resolvedProjectDir),
              path: resolvedProjectDir,
              prompt: entry.originalPrompt,
              sessionId,
              createdAt: new Date(convexSession.lastActivity).toISOString(),
              files: [],
              metadata: {
                ...(diskMetadata?.metadata || {}),
                ...(entry.scaffoldId ? { scaffoldId: entry.scaffoldId } : {}),
                type: entry.projectType,
                status: entry.buildCompleted ? 'completed' : 'created',
              },
            }));
          }

          log.info('Session restored from Convex', { sessionId, state: restoredState });
          return { entry, metadata: convexSession, buildInterrupted: convexSession.state === 'running' };
        }
      } catch (err) {
        // An ownership refusal is final. Swallowing it let the caller fall
        // through to disk and then to creating a fresh session under the
        // owner's sessionId, which repointed the persisted row at them.
        if (err?.code === 'FORBIDDEN') throw err;
        log.debug('Convex session restore failed, falling back to disk', { error: err.message });
      }
    }

    // ── Disk fallback (original logic) ───────────────────────────────
    const baseDir = projectService.resolveUserDir(userId);

    try {
      if (!baseDir) return null;
      await fs.access(baseDir);
    } catch {
      return null;
    }

    let metadata = null;
    let projectDir = null;

    try {
      const entries = await fs.readdir(baseDir, { withFileTypes: true });
      for (const dirEntry of entries) {
        if (!dirEntry.isDirectory()) continue;
        const dirPath = path.join(baseDir, dirEntry.name);
        try {
          const meta = await readMetadata(dirPath);
          if (!meta) continue;
          if (meta.sessionId === sessionId) {
            metadata = meta;
            projectDir = path.join(baseDir, dirEntry.name);
            break;
          }
        } catch { /* skip */ }
      }
    } catch {
      return null;
    }

    if (!metadata || !projectDir) return null;

    if (enforceBinding && isAnonymousUserId(userId) && !anonymousBindingAllows({
      ownerUserId: userId, callerUserId: userId, ownerBinding: metadata.anonBinding || null, callerBinding,
    })) {
      log.warn('restoreSession refused: anonymous caller is not the creating browser (disk)', { sessionId });
      throw anonymousRestoreForbidden();
    }

    log.info('Found persisted session on disk', { sessionId, projectDir });

    const modelId = metadata.model || DEFAULT_MODEL;
    const resolved = resolveModel(modelId);
    const providerId = resolved?.provider || 'unknown';
    const model = resolved?.model || { id: modelId };
    const contextWindow = getContextWindow(modelId);

    const conversation = new ConversationManager({ contextWindow });

    const savedMessages = await readConversationFile(projectDir);
    if (savedMessages && savedMessages.length > 0) {
      conversation.importMessages(savedMessages);
      conversation.markAllPersisted();
      log.info('Rehydrated conversation from CONVERSATION.md', {
        sessionId, messages: savedMessages.length,
      });
    }

    // Q-15: if an in-memory checkpoint exists from a prior build in this
    // process, hydrate compaction stats so the context manager does not
    // re-compact already-summarised history.
    const checkpoint = await getGlobalCheckpointStore().load(sessionId);
    if (checkpoint) {
      hydrateManagerFromCheckpoint(conversation, checkpoint);
      log.info('Hydrated conversation from checkpoint', {
        sessionId, turnIndex: checkpoint.lastTurnIndex,
      });
    }

    const restoredState = metadata.sessionState === 'running' ? 'idle' : (metadata.sessionState || 'idle');

    const entry = createSessionShape({
      conversation,
      ...(metadata.anonBinding ? { anonBinding: metadata.anonBinding } : {}),
      userId,
      sessionId,
      projectId: metadata.id || null,
      projectUuid: metadata.uuid || null,
      appName: metadata.name || null,
      projectDir,
      provider: providerId,
      model: model.id,
      autoRouting: metadata.autoRouting === true || modelId === 'd4f',
      requestedModel: metadata.requestedModel || modelId,
      routingReceipts: metadata.routingReceipts || [],
      state: restoredState,
      scaffoldId: metadata.scaffoldId || metadata.metadata?.scaffoldId || null,
      recipe: metadata.recipe || null,
      projectType: projectTypeForScaffold(metadata.scaffoldId || metadata.metadata?.scaffoldId)
        || metadata.projectType
        || metadata.metadata?.type
        || 'static',
      originalPrompt: metadata.originalPrompt || metadata.prompt || '',
      qaHistory: metadata.qaHistory || [],
      questionHistory: metadata.questionHistory || [],
      questionCount: metadata.questionCount || 0,
      lastQuestion: metadata.lastQuestion || null,
      currentPlan: metadata.currentPlan || null,
      followUpHistory: metadata.followUpHistory || [],
      chatHistory: metadata.chatHistory || [],
      buildCount: metadata.buildCount || 0,
      buildLedger: metadata.buildLedger || [],
      lastBuildOutcome: metadata.lastBuildOutcome || null,
      qualityBaseline: metadata.qualityBaseline || null,
      published: metadata.published || false,
      forkedFrom: metadata.forkedFrom || null,
      templateTitle: metadata.templateTitle || null,
      buildCompleted: metadata.metadata?.status === 'completed',
    });

    sessions.set(sessionId, entry);
    redisStore(sessionId, entry).catch(() => {});
    if (metadata.sessionState === 'running') {
      persistSession(sessionId).catch((err) =>
        log.debug('Interrupted disk session normalization failed', { sessionId, error: err.message }));
    }

    // Register in projectService so /preview/ and /read-file routes can find this project
    if (entry.projectId && projectDir) {
      projectService.projectsMetadata.set(entry.projectId, buildRestoredProjectCacheRecord({
        ...entry, userId: metadata.userId,
      }, {
        id: entry.projectId,
        name: metadata.name || '',
        fullName: metadata.fullName || path.basename(projectDir),
        path: projectDir,
        prompt: entry.originalPrompt,
        sessionId,
        createdAt: metadata.createdAt || new Date().toISOString(),
        files: metadata.files || [],
        metadata: {
          ...(metadata.metadata || {}),
          ...(entry.scaffoldId ? { scaffoldId: entry.scaffoldId } : {}),
          type: entry.projectType,
          status: metadata.metadata?.status || 'completed',
        },
      }));
    }

    // Backfill to Convex so future restores are fast (fire-and-forget)
    if (convexApi) {
      convexMutation(convexApi.sessions.create, {
        sessionId,
        userId,
        projectId: entry.projectId || '',
        projectDir: projectService.toRelativePath(projectDir),
        model: model.id,
        provider: providerId,
        state: restoredState,
        projectType: entry.projectType,
        originalPrompt: entry.originalPrompt,
        name: metadata.name || path.basename(projectDir),
      }).catch(err => log.debug('Convex session backfill failed', { error: err.message }));
    }

    log.info('Session restored from disk', { sessionId, state: restoredState, published: entry.published });

    return {
      entry,
      metadata,
      buildInterrupted: metadata.sessionState === 'running',
    };
  } finally {
    restoreLocks.delete(sessionId);
  }
}

/**
 * Touch session activity timestamp.
 */
export function touchSession(sessionId) {
  const entry = sessions.get(sessionId);
  if (entry) {
    const now = Date.now();
    entry.lastActivity = now;
    entry._expiryWarned = false;
    touchSessionRedis(sessionId).catch(() => {});

    // Touch Convex sparingly. This runs on every WS message, while full
    // session saves/updates also refresh lastActivity. Writing on every
    // message creates avoidable Convex OCC conflicts with sessions.update/save.
    if (entry._convexTouchInFlight) return;
    if (now - (entry._lastConvexTouchAt || 0) < CONVEX_TOUCH_MIN_INTERVAL_MS) return;
    entry._lastConvexTouchAt = now;
    entry._convexTouchInFlight = true;

    getConvexApi()
      .then(api => {
        if (!api) return null;
        return convexMutation(api.sessions.touch, {
          sessionId,
          minIntervalMs: CONVEX_TOUCH_MIN_INTERVAL_MS,
        });
      })
      .catch(err => log.debug('Convex session touch failed', { sessionId, error: err.message }))
      .finally(() => { entry._convexTouchInFlight = false; });
  }
}

export { sessions };
