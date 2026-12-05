/**
 * Session Service — Convex-only session persistence.
 *
 * All session CRUD operations go through Convex.
 * PostgreSQL has been fully removed.
 */
import { fileURLToPath } from 'url';
import path from 'path';
import fs from 'fs';
import { convexQuery, convexMutation } from '../lib/convexClient.js';
import { projectService } from './projectService.js';

// Lazy-load api reference to avoid issues if _generated doesn't exist yet
let api = null;
function findConvexApi() {
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 5; i++) {
    dir = path.dirname(dir);
    const candidate = path.join(dir, 'convex', '_generated', 'api.js');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}
async function getApi() {
  if (!api) {
    try {
      const apiPath = findConvexApi();
      if (!apiPath) return null;
      const mod = await import(apiPath);
      api = mod.api;
    } catch {
      return null;
    }
  }
  return api;
}

/**
 * Save a session (upsert — insert or update on conflict).
 */
export async function saveSession(sessionData) {
  const { userId, sessionId, name, messages, projectId, model, projectPath } = sessionData;

  const convexApi = await getApi();
  if (!convexApi) {
    throw new Error('Convex is not available for session persistence');
  }

  const id = await convexMutation(convexApi.sessions.save, {
    userId,
    sessionId,
    name: name || `Session ${new Date().toLocaleDateString()}`,
    messages,
    projectId: projectId || undefined,
    model: model || undefined,
    projectPath: projectService.toRelativePath(projectPath) || undefined,
  });

  return {
    $id: String(id),
    sessionId,
    name: name || `Session ${new Date().toLocaleDateString()}`,
    $createdAt: new Date().toISOString(),
    $updatedAt: new Date().toISOString(),
  };
}

/**
 * Get all sessions for a user.
 */
export async function getUserSessions(userId) {
  const convexApi = await getApi();
  if (!convexApi) return [];

  const sessions = await convexQuery(convexApi.sessions.listByUser, { userId });
  return (sessions || []).map(s => ({
    id: s._id,
    sessionId: s.sessionId,
    name: s.name || `Session`,
    messages: s.messages || [],
    projectId: s.projectId,
    model: s.model,
    projectPath: s.projectPath,
    createdAt: new Date(s.lastActivity).toISOString(),
    updatedAt: new Date(s.lastActivity).toISOString(),
  }));
}

/**
 * Get a specific session.
 */
export async function getSession(userId, sessionId) {
  const convexApi = await getApi();
  if (!convexApi) return null;

  const session = await convexQuery(convexApi.sessions.get, { sessionId });
  if (!session || session.userId !== userId) return null;

  return {
    id: session._id,
    sessionId: session.sessionId,
    name: session.name || 'Session',
    messages: session.messages || [],
    projectId: session.projectId,
    model: session.model,
    projectPath: session.projectPath,
    buildLogEntries: session.buildLogEntries || [],
    toolExecutionLog: session.toolExecutionLog || [],
    createdAt: new Date(session.lastActivity).toISOString(),
    updatedAt: new Date(session.lastActivity).toISOString(),
  };
}

/** Persist the bounded workspace build/tool timeline for its verified owner. */
export async function updateSessionBuildLog(userId, sessionId, {
  buildLogEntries,
  toolExecutionLog,
}) {
  const convexApi = await getApi();
  if (!convexApi) {
    throw new Error('Convex is not available for session persistence');
  }

  return await convexMutation(convexApi.sessions.updateBuildLog, {
    userId,
    sessionId,
    buildLogEntries,
    toolExecutionLog,
  });
}

/**
 * Delete a session.
 */
export async function deleteSession(userId, sessionId) {
  const convexApi = await getApi();
  if (!convexApi) return false;

  try {
    await convexMutation(convexApi.sessions.remove, { sessionId, userId });
    return true;
  } catch (err) {
    console.error('[sessionService] Convex delete failed:', err.message);
    return false;
  }
}
