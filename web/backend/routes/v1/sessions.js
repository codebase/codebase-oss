/**
 * @openapi
 * /api/v1/sessions:
 *   get:
 *     summary: List saved sessions
 *     tags: [Sessions]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 50 }
 *     responses:
 *       200:
 *         description: Session list
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessions: { type: array, items: { type: object, properties: { sessionId: { type: string }, projectId: { type: string }, model: { type: string }, createdAt: { type: string } } } }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       500:
 *         description: Internal server error
 *
 * /api/v1/sessions/{sessionId}:
 *   get:
 *     summary: Get session details
 *     tags: [Sessions]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Session details
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 session: { type: object }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 *
 * /api/v1/sessions/{sessionId}/messages:
 *   get:
 *     summary: Get durable session transcript
 *     description: Returns the saved conversation history for a session.
 *     tags: [Sessions]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 50, minimum: 1, maximum: 100 }
 *       - in: query
 *         name: offset
 *         schema: { type: integer, default: 0, minimum: 0 }
 *     responses:
 *       200:
 *         description: Paginated transcript
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 sessionId: { type: string }
 *                 total: { type: integer }
 *                 limit: { type: integer }
 *                 offset: { type: integer }
 *                 messages:
 *                   type: array
 *                   items:
 *                     type: object
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 */
import { Router } from 'express';
import { PAGE_LIMIT_DEFAULT, PAGE_LIMIT_MAX } from '../../constants/api.js';
import { requireApiKey } from '../../middleware/apiKeyAuth.js';
import { rateLimit } from '../../middleware/rateLimit.js';
import { convexQuery } from '../../lib/convexClient.js';
import { createLogger } from '../../lib/logger.js';
import { getSession, restoreSession } from '../../agent/sessionManager.js';
import { createJWT } from '../oauth.js';
import { clientIp } from '../../lib/clientIp.js';

const log = createLogger('V1Sessions');

const router = Router();
const ATTACH_TOKEN_TTL_SECONDS = 5 * 60;

let _convexApi = null;
// sessions.get / sessions.listByUser are internal* in convex, so they live on
// the `internal` namespace only — resolving `.api` produced undefined refs.
async function getConvexApi() {
  if (_convexApi) return _convexApi;
  _convexApi = (await import(['..', '..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal;
  return _convexApi;
}

function sessionBelongsToCaller(session, req) {
  if (!session) return false;
  const callerScopes = req.apiKey?.scopes || [];
  return callerScopes.includes('admin:*') || session.userId === req.userId;
}

function parsePageLimit(raw) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return PAGE_LIMIT_DEFAULT;
  return Math.min(Math.max(parsed, 1), PAGE_LIMIT_MAX);
}

function parsePageOffset(raw) {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(parsed, 0);
}

async function getPersistedSessionRecord(sessionId) {
  const api = await getConvexApi();
  if (!api?.sessions?.get) return null;
  return convexQuery(api.sessions.get, { sessionId });
}

async function loadPersistedSessionArtifacts(sessionId, restoredMetadata = null) {
  const record = restoredMetadata || await getPersistedSessionRecord(sessionId);
  return {
    buildLogEntries: Array.isArray(record?.buildLogEntries) ? record.buildLogEntries : [],
    toolExecutionLog: Array.isArray(record?.toolExecutionLog) ? record.toolExecutionLog : [],
    persistedStatus: record?.metadata?.status || record?.status || null,
    persistedBuildCompleted: Boolean(record?.buildCompleted),
  };
}

function buildAttachSessionPayload(session, {
  buildInterrupted = false,
  buildCompleted = session.state === 'idle' && !!session.projectId,
  buildLogEntries = [],
  toolExecutionLog = [],
} = {}) {
  const isTemplateFork = !!session?.forkedFrom;
  return {
    sessionId: session.sessionId,
    projectId: session.projectId || null,
    projectDir: session.projectDir || null,
    model: session.model || null,
    state: session.state || 'idle',
    qaHistory: isTemplateFork ? [] : (session.qaHistory || []),
    chatHistory: isTemplateFork ? [] : (session.chatHistory || []),
    currentPlan: session.currentPlan || null,
    buildCompleted,
    buildRunning: session.state === 'running',
    buildInterrupted,
    buildLedger: session.buildLedger || [],
    published: session.published || false,
    forkedFrom: session.forkedFrom || null,
    templateTitle: session.templateTitle || null,
    buildLogEntries,
    toolExecutionLog,
  };
}

function buildWebSocketUrl(req, sessionId) {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const forwardedHost = String(req.headers['x-forwarded-host'] || '')
    .split(',')[0]
    .trim();
  const host = forwardedHost || req.get?.('host') || req.headers.host || 'localhost:3001';
  const protocol = forwardedProto === 'https' || req.secure ? 'wss' : 'ws';
  return `${protocol}://${host}/ws?session=${encodeURIComponent(sessionId)}`;
}

function buildAttachTransport(req, sessionId, token) {
  return {
    url: buildWebSocketUrl(req, sessionId),
    authorization: {
      type: 'Bearer',
      token,
      expiresInSeconds: ATTACH_TOKEN_TTL_SECONDS,
      websocketSubprotocolPrefix: 'bearer.',
    },
    sessionRestore: {
      type: 'sessionRestore',
      sessionId,
    },
  };
}

function sessionRateLimitIdentity(req) {
  if (req.userId) {
    return { key: `u:${req.userId}`, tier: 'free' };
  }
  return { key: `ip:${clientIp(req)}`, tier: 'anon' };
}

router.get('/api/v1/sessions', requireApiKey(), async (req, res) => {
  try {
    const api = await getConvexApi();
    const sessions = await convexQuery(api.sessions.listByUser, {
      userId: req.userId,
      limit: parsePageLimit(req.query.limit),
    });
    res.json({ sessions: sessions || [] });
  } catch (err) {
    log.warn('v1.list_sessions failed', { error: err.message });
    res.status(500).json({ error: 'Failed to list sessions' });
  }
});

router.get('/api/v1/sessions/:sessionId', requireApiKey(), async (req, res) => {
  try {
    const session = await getPersistedSessionRecord(req.params.sessionId);
    // 404 on missing or cross-user access — don't leak which sessionIds exist.
    if (!sessionBelongsToCaller(session, req)) {
      return res.status(404).json({ error: 'Session not found' });
    }
    res.json({ session });
  } catch (err) {
    log.warn('v1.get_session failed', { error: err.message });
    res.status(500).json({ error: 'Failed to get session' });
  }
});

router.get('/api/v1/sessions/:sessionId/messages', requireApiKey(), async (req, res) => {
  try {
    const session = await getPersistedSessionRecord(req.params.sessionId);
    if (!sessionBelongsToCaller(session, req)) {
      return res.status(404).json({ error: 'Session not found' });
    }

    const allMessages = Array.isArray(session.messages) ? session.messages : [];
    const limit = parsePageLimit(req.query.limit);
    const offset = parsePageOffset(req.query.offset);

    res.json({
      sessionId: session.sessionId,
      messages: allMessages.slice(offset, offset + limit),
      total: allMessages.length,
      limit,
      offset,
    });
  } catch (err) {
    log.warn('v1.get_session_messages failed', { error: err.message });
    res.status(500).json({ error: 'Failed to get session messages' });
  }
});

/**
 * @openapi
 * /api/v1/sessions/{sessionId}/attach:
 *   post:
 *     summary: Attach to an active session
 *     description: Returns the canonical session snapshot plus websocket attach metadata so remote clients can join an existing build/chat session without creating a new one.
 *     tags: [Sessions]
 *     security:
 *       - ApiKeyAuth: []
 *     parameters:
 *       - in: path
 *         name: sessionId
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200:
 *         description: Session snapshot and websocket attach instructions
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 session:
 *                   type: object
 *                   properties:
 *                     sessionId: { type: string }
 *                     projectId: { type: string, nullable: true }
 *                     model: { type: string, nullable: true }
 *                     state: { type: string }
 *                     buildCompleted: { type: boolean }
 *                     buildRunning: { type: boolean }
 *                     buildInterrupted: { type: boolean }
 *                     buildLogEntries: { type: array, items: { type: object } }
 *                     toolExecutionLog: { type: array, items: { type: object } }
 *                 websocket:
 *                   type: object
 *                   properties:
 *                     url: { type: string }
 *                     authorization:
 *                       type: object
 *                       properties:
 *                         type: { type: string, enum: [Bearer] }
 *                         token: { type: string }
 *                         expiresInSeconds: { type: integer }
 *                         websocketSubprotocolPrefix: { type: string }
 *                     sessionRestore:
 *                       type: object
 *                       properties:
 *                         type: { type: string, enum: [sessionRestore] }
 *                         sessionId: { type: string }
 *       401:
 *         $ref: '#/components/responses/Unauthorized'
 *       404:
 *         $ref: '#/components/responses/NotFound'
 *       500:
 *         description: Internal server error
 */
router.post(
  '/api/v1/sessions/:sessionId/attach',
  requireApiKey({ scopes: ['chat:read'] }),
  rateLimit({ family: 'api.v1.sessions.attach', identifier: sessionRateLimitIdentity }),
  async (req, res) => {
    const { sessionId } = req.params;
    try {
      let session = getSession(sessionId);
      let buildInterrupted = false;
      let restoredMetadata = null;

      if (session) {
        if (!sessionBelongsToCaller(session, req)) {
          return res.status(404).json({ error: 'Session not found' });
        }
      } else {
        let restored = null;
        try {
          restored = await restoreSession(sessionId, req.userId);
        } catch (err) {
          if (err?.code === 'FORBIDDEN') {
            return res.status(404).json({ error: 'Session not found' });
          }
          throw err;
        }

        if (!restored?.entry) {
          return res.status(404).json({ error: 'Session not found' });
        }

        session = restored.entry;
        restoredMetadata = restored.metadata || null;
        buildInterrupted = Boolean(restored.buildInterrupted);
      }

      const artifacts = await loadPersistedSessionArtifacts(sessionId, restoredMetadata);
      const buildCompleted = Boolean(
        session.buildCompleted
        || artifacts.persistedBuildCompleted
        || artifacts.persistedStatus === 'completed'
        || (!buildInterrupted && session.state === 'idle' && session.projectId)
      );
      const token = createJWT({
        sub: session.userId || req.userId,
        scopes: req.apiKey?.scopes || [],
        client_id: 'session-attach',
        sessionId,
      }, ATTACH_TOKEN_TTL_SECONDS);

      res.json({
        session: buildAttachSessionPayload(session, {
          buildInterrupted,
          buildCompleted,
          buildLogEntries: artifacts.buildLogEntries,
          toolExecutionLog: artifacts.toolExecutionLog,
        }),
        websocket: buildAttachTransport(req, sessionId, token),
      });
    } catch (err) {
      log.warn('v1.attach_session failed', { sessionId, error: err.message });
      res.status(500).json({ error: 'Failed to attach to session' });
    }
  },
);

export default router;
