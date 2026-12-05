/**
 * Transport-neutral build event sinks.
 *
 * The build pipeline emits typed events. Browser WebSockets, REST collectors,
 * background jobs, future CLI, and SDK callers adapt those events at the edge.
 */

const MAX_REPLAY_EVENTS = 500;
// Global bound on how many sessions keep a replay buffer. Sessions are
// cleared when evicted or destroyed (sessionManager); this cap is the
// backstop for sessions that never reach either path (v1 API builds,
// crashes mid-build). Map order doubles as recency: every write re-inserts.
export const MAX_REPLAY_SESSIONS = 200;
const replayEventsBySession = new Map();
const listenersBySession = new Map();

export function recordBuildEvent(sessionId, type, payload = {}) {
  if (!sessionId) return null;
  const event = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ts: Date.now(),
    type,
    payload,
  };
  const events = replayEventsBySession.get(sessionId) || [];
  events.push(event);
  if (events.length > MAX_REPLAY_EVENTS) events.splice(0, events.length - MAX_REPLAY_EVENTS);
  replayEventsBySession.delete(sessionId);
  replayEventsBySession.set(sessionId, events);
  evictOldestReplaySessions();

  for (const listener of listenersBySession.get(sessionId) || []) {
    listener(event);
  }
  return event;
}

function evictOldestReplaySessions() {
  if (replayEventsBySession.size <= MAX_REPLAY_SESSIONS) return;
  // Prefer dropping sessions nobody is listening to; fall back to strict
  // oldest-first so the cap always holds.
  for (const id of replayEventsBySession.keys()) {
    if (replayEventsBySession.size <= MAX_REPLAY_SESSIONS) return;
    if (!listenersBySession.has(id)) replayEventsBySession.delete(id);
  }
  for (const id of replayEventsBySession.keys()) {
    if (replayEventsBySession.size <= MAX_REPLAY_SESSIONS) return;
    replayEventsBySession.delete(id);
  }
}

/** Number of sessions holding a replay buffer (observability + tests). */
export function replaySessionCount() {
  return replayEventsBySession.size;
}

export function getBuildEvents(sessionId, { sinceId = null } = {}) {
  const events = replayEventsBySession.get(sessionId) || [];
  if (!sinceId) return [...events];
  const idx = events.findIndex((event) => event.id === sinceId);
  return idx >= 0 ? events.slice(idx + 1) : [...events];
}

export function subscribeBuildEvents(sessionId, listener) {
  if (!sessionId || typeof listener !== 'function') return () => {};
  const listeners = listenersBySession.get(sessionId) || new Set();
  listeners.add(listener);
  listenersBySession.set(sessionId, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) listenersBySession.delete(sessionId);
  };
}

export function clearBuildEvents(sessionId) {
  replayEventsBySession.delete(sessionId);
  listenersBySession.delete(sessionId);
}

export function createReplayBuildEventSink(sessionId) {
  return {
    kind: 'replay',
    emit(type, payload = {}) {
      recordBuildEvent(sessionId, type, payload);
      return true;
    },
  };
}

export function createWebSocketBuildEventSink(ws) {
  return {
    kind: 'websocket',
    emit(type, payload = {}) {
      if (!ws || ws.readyState !== 1 || typeof ws.send !== 'function') return false;
      ws.send(JSON.stringify({ type, ...payload }));
      return true;
    },
  };
}

export function createSessionBuildEventSink(session) {
  return {
    kind: 'websocket-session',
    emit(type, payload = {}) {
      const message = JSON.stringify({ type, ...payload });
      let sent = false;
      for (const ws of session?.wsClients || []) {
        if (ws?.readyState !== 1 || typeof ws.send !== 'function') continue;
        ws.send(message);
        sent = true;
      }
      return sent;
    },
  };
}

export function createCollectingBuildEventSink() {
  const events = [];
  return {
    kind: 'collecting',
    events,
    emit(type, payload = {}) {
      events.push({ type, ...payload });
      return true;
    },
  };
}

export function createNoopBuildEventSink() {
  return {
    kind: 'noop',
    emit() {
      return false;
    },
  };
}

export function isBuildEventSink(value) {
  return !!value && typeof value.emit === 'function';
}

export function createBuildEventSink(target) {
  if (isBuildEventSink(target)) return target;
  if (target && typeof target.send === 'function') {
    return createWebSocketBuildEventSink(target);
  }
  return createNoopBuildEventSink();
}

export function emitBuildEvent(sink, type, payload = {}) {
  if (!sink || typeof sink.emit !== 'function') return false;
  return sink.emit(type, payload);
}
