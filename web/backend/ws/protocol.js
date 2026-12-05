/**
 * WebSocket Protocol Helpers
 *
 * Thin layer for sending typed WS messages.
 * All outgoing messages go through here for consistency.
 */

/**
 * Send a typed JSON message over a WebSocket connection.
 * @param {import('ws').WebSocket} ws
 * @param {string} type - Message type (e.g. 'ready', 'chunk', 'file-created')
 * @param {Record<string, unknown>} [payload={}] - Additional fields merged into the message
 */
export function send(ws, type, payload = {}) {
  if (ws.readyState !== 1) return; // Only send if OPEN
  ws.send(JSON.stringify({ type, ...payload }));
}

/**
 * Send an error message.
 * @param {import('ws').WebSocket} ws
 * @param {string} message
 */
export function sendError(ws, message) {
  send(ws, 'error', { message });
}

/**
 * Broadcast a typed JSON message to all OPEN clients in a Set.
 * @param {Set<import('ws').WebSocket>} clients
 * @param {string} type
 * @param {Record<string, unknown>} [payload={}]
 */
export function broadcast(clients, type, payload = {}) {
  const msg = JSON.stringify({ type, ...payload });
  for (const ws of clients) {
    if (ws.readyState === 1) ws.send(msg);
  }
}

/**
 * Send a session event to whichever clients are connected now. Async handlers
 * must not reply only to the socket that started the work: the user may have
 * navigated away and reconnected while a provider call was still running.
 */
export function sendToSession(session, fallbackWs, type, payload = {}) {
  if (session?.wsClients?.size > 0) {
    broadcast(session.wsClients, type, payload);
    return;
  }
  send(fallbackWs, type, payload);
}
