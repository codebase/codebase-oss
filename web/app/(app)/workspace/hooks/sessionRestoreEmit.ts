/**
 * Q-17: Client-initiated session restore envelope.
 *
 * On a WebSocket reconnect the client emits `sessionRestore` so the server
 * re-sends `session-restored` + any in-flight build catch-up events. The
 * server handler is idempotent, so repeated emits do not double-write
 * chat/QA history.
 */
export interface SessionRestoreEnvelope {
  type: 'sessionRestore';
  sessionId: string;
}

export function buildSessionRestoreEnvelope(sessionId: string): SessionRestoreEnvelope | null {
  if (!sessionId || typeof sessionId !== 'string') return null;
  return { type: 'sessionRestore', sessionId };
}

/**
 * Send a sessionRestore envelope over the given WebSocket. Safe to call on a
 * closed/closing socket — simply no-ops. Returns true when bytes were sent.
 */
export function sendSessionRestore(
  ws: Pick<WebSocket, 'readyState' | 'send'> | null,
  sessionId: string,
): boolean {
  if (!ws) return false;
  if (ws.readyState !== 1 /* OPEN */) return false;
  const envelope = buildSessionRestoreEnvelope(sessionId);
  if (!envelope) return false;
  ws.send(JSON.stringify(envelope));
  return true;
}
