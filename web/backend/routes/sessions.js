/**
 * Session REST Routes
 *
 * POST   /sessions/save       - persist session state
 * GET    /sessions             - list user sessions
 * GET    /sessions/:sessionId  - get specific session
 * DELETE /sessions/:sessionId  - delete session + project dir
 */
import { Router } from 'express';
import path from 'path';
import { promises as fs } from 'fs';
import { existsSync } from 'fs';
import {
  saveSession,
  getUserSessions,
  getSession,
  deleteSession,
  updateSessionBuildLog,
} from '../services/sessionService.js';
import { projectService } from '../services/projectService.js';
import { remapLegacyProjectPath, userDirName } from '../lib/projectPaths.js';
import { requireAuthOrSession, getSessionExternalId, verifyJWT } from './oauth.js';
import { isValidQaToken, extractQaUserId } from '../lib/qaTokens.js';
import { env } from '../lib/env.js';

const router = Router();
const MAX_PERSISTED_LOG_ENTRIES = 500;

function boundedLogEntries(value) {
  return Array.isArray(value) ? value.slice(-MAX_PERSISTED_LOG_ENTRIES) : [];
}

/**
 * Ownership gate for routes that still take an explicit `userId` argument
 * (favorites). The session routes in this file do NOT use it: they ignore any
 * client-supplied userId entirely and derive the caller from req.auth.sub.
 */
export async function requireSessionOwner(req, res, next) {
  const userId = req.method === 'GET'
    ? req.query.userId
    : (req.body?.userId ?? req.query.userId);
  if (!userId) {
    return res.status(400).json({ success: false, error: 'userId is required' });
  }
  if (userId === 'anonymous' || String(userId).startsWith('anon_')) return next();

  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const payload = verifyJWT(authHeader.slice('Bearer '.length).trim());
    if (payload?.sub === userId) return next();
  }

  const sessionUser = await getSessionExternalId(req);
  if (sessionUser === userId) return next();

  const qaToken = req.query.token || req.headers['x-qa-token'];
  if (isValidQaToken(qaToken, env.QA_TOKEN)) {
    const qaUser = extractQaUserId(qaToken);
    if (!qaUser || qaUser === userId) return next();
  }

  return res.status(403).json({ success: false, error: 'not_authorized_for_user' });
}


/**
 * A project directory the caller owns: strictly inside
 * `<baseOutputDir>/<userId>/`. Anything else (another user's tree, the whole
 * user dir, a path smuggled in via an old session row) is refused, because
 * session delete removes this directory recursively.
 */
export function ownedProjectDir(userId, candidate, baseOutputDir = projectService.baseOutputDir) {
  if (!userId || typeof candidate !== 'string' || !candidate) return null;
  const name = userDirName(userId);
  const userDir = path.resolve(baseOutputDir, name);
  if (!name || path.dirname(userDir) !== path.resolve(baseOutputDir)) return null;
  // A cached path may still name the legacy `x402:0x…` folder.
  const resolved = path.resolve(remapLegacyProjectPath(baseOutputDir, path.resolve(candidate)));
  return resolved.startsWith(userDir + path.sep) ? resolved : null;
}

// All session routes are scoped to the authenticated caller. `userId` is
// ALWAYS taken from the verified identity (req.auth.sub), never from the
// client-supplied body/query — otherwise any caller could read or delete
// another user's sessions and project directory by spoofing userId (IDOR).

// Save current session
router.post('/sessions/save', requireAuthOrSession, async (req, res) => {
  try {
    const userId = req.auth.sub;
    // projectPath is never taken from the client: it later decides which
    // directory session delete removes.
    const { sessionId, name, messages, projectId, model } = req.body;

    if (!sessionId) {
      return res.status(400).json({ success: false, error: 'sessionId is required' });
    }

    // Try to resolve project path from projectService
    let actualProjectPath = null;
    if (projectId) {
      try {
        const cachedProject = projectService.getProjectById(projectId);
        const cachedPath = cachedProject ? ownedProjectDir(userId, cachedProject.path) : null;
        if (cachedPath) {
          actualProjectPath = cachedPath;
        } else {
          try {
            const userDir = projectService.resolveUserDir(userId);
            if (userDir && existsSync(userDir)) {
              const dirs = await fs.readdir(userDir, { withFileTypes: true });
              for (const dir of dirs) {
                if (dir.isDirectory() && dir.name.endsWith(`-${projectId}`)) {
                  actualProjectPath = path.join(userDir, dir.name);
                  break;
                }
              }
            }
          } catch (dirError) {
            console.error('Error reading user directory:', dirError);
          }
        }
      } catch (error) {
        console.error('Error getting project path:', error);
      }
    }

    const savedSession = await saveSession({
      userId,
      sessionId,
      name: name || `Session ${new Date().toLocaleDateString()}`,
      messages: messages || [],
      projectId: projectId || null,
      model: model || null,
      projectPath: projectService.toRelativePath(actualProjectPath) || undefined,
    });

    res.json({
      success: true,
      session: {
        id: savedSession.$id,
        sessionId: savedSession.sessionId,
        name: savedSession.name,
        createdAt: savedSession.$createdAt,
        updatedAt: savedSession.$updatedAt,
      },
    });
  } catch (error) {
    console.error('Error saving session:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to save session' });
  }
});

// Get all sessions for a user
router.get('/sessions', requireAuthOrSession, async (req, res) => {
  try {
    const userId = req.auth.sub;
    const sessions = await getUserSessions(userId);
    res.json({
      success: true,
      sessions: sessions.map((s) => ({
        id: s.id,
        sessionId: s.sessionId,
        name: s.name,
        messageCount: s.messages.length,
        projectId: s.projectId,
        model: s.model,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      })),
    });
  } catch (error) {
    console.error('Error getting sessions:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to get sessions' });
  }
});

// Persist the live workspace timeline without trusting the body userId.
router.put('/sessions/:sessionId/build-log', requireAuthOrSession, async (req, res) => {
  try {
    const updated = await updateSessionBuildLog(req.auth.sub, req.params.sessionId, {
      buildLogEntries: boundedLogEntries(req.body?.buildLogEntries),
      toolExecutionLog: boundedLogEntries(req.body?.toolExecutionLog),
    });
    if (!updated) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('Error persisting session build log:', error);
    return res.status(500).json({ success: false, error: 'Failed to persist build log' });
  }
});

// Get a specific session
router.get('/sessions/:sessionId', requireAuthOrSession, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.auth.sub;

    const session = await getSession(userId, sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    res.json({ success: true, session });
  } catch (error) {
    console.error('Error getting session:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to get session' });
  }
});

// Delete a session
router.delete('/sessions/:sessionId', requireAuthOrSession, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const userId = req.auth.sub;

    const session = await getSession(userId, sessionId);
    if (!session) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    const deleted = await deleteSession(userId, sessionId);
    if (!deleted) {
      return res.status(404).json({ success: false, error: 'Session not found' });
    }

    // Delete project directory if stored in DB (never trust client-provided paths)
    const pathToDelete = session?.projectPath ? projectService.toAbsolutePath(session.projectPath) : null;
    // Only ever delete a directory inside the caller's own project folder.
    const resolvedPath = ownedProjectDir(userId, pathToDelete);
    if (pathToDelete && !resolvedPath) {
      console.warn('[Sessions] Refused to delete a project directory outside the caller\'s folder');
    }
    if (resolvedPath) {
      if (existsSync(resolvedPath)) {
        try {
          await fs.rm(resolvedPath, { recursive: true, force: true });
          console.log(`[Sessions] Deleted project directory: ${resolvedPath}`);
        } catch (deleteError) {
          console.error(`[Sessions] Error deleting project directory: ${deleteError.message}`);
        }
      }
    }

    res.json({ success: true, message: 'Session and project deleted successfully' });
  } catch (error) {
    console.error('Error deleting session:', error);
    res.status(500).json({ success: false, error: error.message || 'Failed to delete session' });
  }
});

export default router;
