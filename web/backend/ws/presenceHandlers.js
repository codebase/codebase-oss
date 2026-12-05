/**
 * Multiplayer Presence Handlers (Q-55 Phase 3)
 *
 * Message handlers for typing indicators, cursor relay, and peer chat.
 * Each handler receives the sender WS, parsed data, the session's
 * wsClients Set, and wsClientsMeta Map.
 *
 * Peer chat messages are persisted to Convex for reload survival.
 */
import { broadcastExcept } from './presence.js';
import { broadcast, send } from './protocol.js';
import { convexMutation } from '../lib/convexClient.js';

// Lazy Convex function refs
let _convexRefs = null;
async function getApi() {
  if (_convexRefs) return _convexRefs;
  try {
    const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
    _convexRefs = { api: mod.api, internal: mod.internal };
    return _convexRefs;
  } catch { return null; }
}

/**
 * Handle a `typing` C→S message. Relays `typing-start` or `typing-stop`
 * to all clients except the sender.
 */
export function handleTypingMessage(senderWs, data, wsClients, wsClientsMeta) {
  const meta = wsClientsMeta.get(senderWs);
  if (!meta) return;

  if (data.active) {
    broadcastExcept(wsClients, senderWs, 'typing-start', {
      userId: meta.userId,
      participantId: meta.participantId,
      displayName: meta.displayName,
    });
  } else {
    broadcastExcept(wsClients, senderWs, 'typing-stop', {
      userId: meta.userId,
      participantId: meta.participantId,
    });
  }
}

/**
 * Handle a `cursor-move` C→S message. Updates the sender's cursor in
 * clientsMeta and relays `cursor-update` to all other clients.
 */
export function handleCursorMove(senderWs, data, wsClients, wsClientsMeta) {
  const meta = wsClientsMeta.get(senderWs);
  if (!meta) return;

  const cursor = {
    x: data.x,
    y: data.y,
    view: data.view,
    ...(data.file ? { file: data.file } : {}),
  };
  meta.cursor = cursor;
  meta.lastCursorAt = Date.now();

  broadcastExcept(wsClients, senderWs, 'cursor-update', {
    userId: meta.userId,
    participantId: meta.participantId,
    ...cursor,
  });
}

/**
 * Handle a `peer-chat` C→S message. Broadcasts `peer-message` to ALL
 * clients (including sender, so they see their own message in the rail).
 * Viewers cannot send peer chat. Persists to Convex for reload survival.
 */
export function handlePeerChat(senderWs, data, wsClients, wsClientsMeta, sessionId) {
  const meta = wsClientsMeta.get(senderWs);
  if (!meta) return;
  if (meta.role === 'viewer') return;
  if (!data.content || typeof data.content !== 'string' || !data.content.trim()) return;

  const timestamp = Date.now();
  const msg = JSON.stringify({
    type: 'peer-message',
    userId: meta.userId,
    displayName: meta.displayName,
    avatarColor: meta.avatarColor,
    content: data.content,
    timestamp,
  });

  for (const ws of wsClients) {
    if (ws.readyState === 1) ws.send(msg);
  }

  // Persist to Convex (fire-and-forget)
  if (sessionId) {
    getApi().then(refs => {
      const fn = refs?.internal?.peerMessages?.send;
      if (!fn) return;
      convexMutation(fn, {
        sessionId,
        userId: meta.userId,
        displayName: meta.displayName,
        avatarColor: meta.avatarColor,
        content: data.content,
        timestamp,
      }).catch(() => {}); // Non-fatal
    });
  }
}

function peerMessageFromAnnotation(meta, content, timestamp) {
  return {
    userId: meta.userId,
    displayName: meta.displayName,
    avatarColor: meta.avatarColor,
    content,
    timestamp,
  };
}

function appendAnnotationHistory(session, annotation) {
  if (!session.annotationHistory) session.annotationHistory = [];
  const existingIndex = session.annotationHistory.findIndex((item) => item.annotationId === annotation.annotationId);
  if (existingIndex >= 0) {
    session.annotationHistory[existingIndex] = {
      ...session.annotationHistory[existingIndex],
      ...annotation,
    };
  } else {
    session.annotationHistory.push(annotation);
  }
}

export function sendAnnotationHistory(ws, session) {
  if (!session?.annotationHistory?.length) return;
  for (const annotation of session.annotationHistory) {
    send(ws, 'annotation-created', annotation);
  }
}

export function handleAnnotationCreate(senderWs, data, session, sessionId) {
  const meta = session?.wsClientsMeta?.get(senderWs);
  if (!meta || !session?.wsClients) return;
  if (!data.content || typeof data.content !== 'string' || !data.content.trim()) return;

  const timestamp = Date.now();
  const annotation = {
    annotationId: data.commentId || data.annotationId || `ann_${timestamp}_${Math.random().toString(36).slice(2, 8)}`,
    sessionId,
    projectId: typeof data.projectId === 'string' ? data.projectId : undefined,
    createdBy: meta.userId,
    displayName: meta.displayName,
    avatarColor: meta.avatarColor,
    x: Number(data.x) || 0,
    y: Number(data.y) || 0,
    page: typeof data.page === 'string' ? data.page : '/',
    content: data.content.trim(),
    status: 'open',
    createdAt: timestamp,
    replies: [],
  };

  appendAnnotationHistory(session, annotation);
  broadcast(session.wsClients, 'annotation-created', annotation);
  broadcast(session.wsClients, 'peer-message', peerMessageFromAnnotation(
    meta,
    `Commented on preview: ${annotation.content}`,
    timestamp,
  ));

  getApi().then(refs => {
    const createAnnotation = refs?.internal?.annotations?.create;
    const sendPeerMessage = refs?.internal?.peerMessages?.send;
    if (createAnnotation) {
      convexMutation(createAnnotation, {
        sessionId,
        ...(annotation.projectId ? { projectId: annotation.projectId } : {}),
        createdBy: meta.userId,
        displayName: meta.displayName,
        avatarColor: meta.avatarColor,
        x: annotation.x,
        y: annotation.y,
        page: annotation.page,
        content: annotation.content,
      }).catch(() => {});
    }
    if (sendPeerMessage) {
      convexMutation(sendPeerMessage, {
        sessionId,
        userId: meta.userId,
        displayName: meta.displayName,
        avatarColor: meta.avatarColor,
        content: `Commented on preview: ${annotation.content}`,
        timestamp,
      }).catch(() => {});
    }
  });
}

export function handleAnnotationReply(senderWs, data, session, sessionId) {
  const meta = session?.wsClientsMeta?.get(senderWs);
  if (!meta || !session?.wsClients) return;
  if (!data.annotationId || !data.content || typeof data.content !== 'string' || !data.content.trim()) return;

  const reply = {
    annotationId: data.annotationId,
    userId: meta.userId,
    displayName: meta.displayName,
    avatarColor: meta.avatarColor,
    content: data.content.trim(),
    createdAt: Date.now(),
  };

  if (!session.annotationHistory) session.annotationHistory = [];
  session.annotationHistory = session.annotationHistory.map((annotation) =>
    annotation.annotationId === data.annotationId
      ? { ...annotation, replies: [...(annotation.replies || []), reply] }
      : annotation,
  );
  broadcast(session.wsClients, 'annotation-reply', reply);
  broadcast(session.wsClients, 'peer-message', peerMessageFromAnnotation(
    meta,
    `Replied to a preview comment: ${reply.content}`,
    reply.createdAt,
  ));
}

export function handleAnnotationResolve(senderWs, data, session) {
  const meta = session?.wsClientsMeta?.get(senderWs);
  if (!meta || !session?.wsClients || !data.annotationId) return;

  session.annotationHistory = (session.annotationHistory || []).map((annotation) =>
    annotation.annotationId === data.annotationId
      ? { ...annotation, status: 'resolved', resolvedBy: meta.userId }
      : annotation,
  );
  broadcast(session.wsClients, 'annotation-resolved', {
    annotationId: data.annotationId,
    resolvedBy: meta.userId,
  });
}

/**
 * Log an activity event to Convex (fire-and-forget).
 */
export function logActivity(sessionId, userId, displayName, action, detail) {
  getApi().then(refs => {
    const fn = refs?.internal?.sessionActivity?.append;
    if (!fn) return;
    convexMutation(fn, {
      sessionId,
      userId,
      displayName,
      action,
      ...(detail ? { detail } : {}),
      timestamp: Date.now(),
    }).catch(() => {}); // Non-fatal
  });
}
