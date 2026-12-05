/**
 * Multiplayer Presence Protocol (Q-55 Phase 2)
 *
 * Pure helpers for presence-related WS message construction and relay.
 * These sit on top of protocol.js and add the multiplayer semantics:
 * - broadcastExcept: relay to all clients except the sender (cursors, typing)
 * - buildPresenceSync: snapshot of online users for new joiners
 * - buildUserJoinedPayload / buildUserLeftPayload: event payloads
 *
 * All functions are pure and testable — no side effects, no I/O.
 */

/**
 * Broadcast a typed JSON message to all OPEN clients except one.
 * Used for cursor relay, typing indicators, and click events where
 * the sender should not receive their own echo.
 *
 * @param {Set<{readyState: number, send: Function}>} clients
 * @param {{readyState: number, send: Function}} except - Client to exclude
 * @param {string} type
 * @param {Record<string, unknown>} [payload={}]
 */
export function broadcastExcept(clients, except, type, payload = {}) {
  const msg = JSON.stringify({ type, ...payload });
  for (const ws of clients) {
    if (ws !== except && ws.readyState === 1) ws.send(msg);
  }
}

/**
 * @typedef {{
 *   userId: string,
 *   displayName: string,
 *   avatarColor: string,
 *   role: string,
 *   joinedAt: number,
 *   cursor: { x: number, y: number, view: string, file?: string } | null,
 *   lastCursorAt: number,
 * }} ClientMeta
 */

/**
 * Build the `presence-sync` payload — a snapshot of all connected users.
 * Sent to a newly connected client so they know who's already in the session.
 *
 * The wire shape carries `participantId` (an opaque per-session id derived
 * from the client meta) instead of the canonical `userId`. The userId is
 * the cross-tenant identifier and was previously broadcast to anyone in
 * the session, enabling user enumeration. Frontends that need to identify
 * "you" rely on the connecting client's own ws context, not on matching
 * userIds across the participant list.
 *
 * @param {Map<any, ClientMeta>} clientsMeta
 * @returns {{ users: Array<{ participantId: string, displayName: string, avatarColor: string, role: string, joinedAt: number, cursor: object | null }> }}
 */
export function buildPresenceSync(clientsMeta) {
  const users = [];
  for (const meta of clientsMeta.values()) {
    users.push({
      participantId: meta.participantId,
      displayName: meta.displayName,
      avatarColor: meta.avatarColor,
      role: meta.role,
      joinedAt: meta.joinedAt,
      cursor: meta.cursor,
    });
  }
  return { users };
}

/**
 * Build the `user-joined` event payload from a ClientMeta entry. Carries
 * only opaque participantId + display fields; never the canonical userId.
 *
 * @param {ClientMeta} meta
 * @returns {{ participantId: string, displayName: string, avatarColor: string, role: string }}
 */
export function buildUserJoinedPayload(meta) {
  return {
    participantId: meta.participantId,
    displayName: meta.displayName,
    avatarColor: meta.avatarColor,
    role: meta.role,
  };
}

/**
 * Build the `user-left` event payload. Uses the participant's opaque id,
 * NOT their canonical userId — same scrubbing rationale as presence-sync.
 *
 * @param {string} participantId
 * @returns {{ participantId: string }}
 */
export function buildUserLeftPayload(participantId) {
  return { participantId };
}
