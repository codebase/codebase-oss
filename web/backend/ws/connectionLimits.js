/**
 * Resource ceilings for the app WebSocket.
 *
 * `ws` defaults maxPayload to 100 MiB, the pre-auth queue held up to 20
 * messages of any size, and one address could open unlimited sockets — so a
 * single client could pin gigabytes of heap before sending one valid frame.
 *
 * The largest legitimate message is a prompt with five images, which the
 * upload path already downscales to roughly 100 KB of base64 each, so 1 MiB
 * leaves generous headroom.
 */

export const WS_MAX_PAYLOAD_BYTES = 1024 * 1024;
export const WS_MAX_CONNECTIONS_PER_IP = 20;
export const WS_PRE_AUTH_QUEUE_MAX_MESSAGES = 20;
// Room for one maximum-size message plus ordinary chatter.
export const WS_PRE_AUTH_QUEUE_MAX_BYTES = 2 * WS_MAX_PAYLOAD_BYTES;

// Application close codes (4000-4999 are ours). 4429 mirrors HTTP 429 so the
// client can tell "slow down" apart from an auth failure (4401/4403).
export const WS_CLOSE_TOO_MANY_CONNECTIONS = 4429;
// RFC 6455 1009: message too big.
export const WS_CLOSE_TOO_BIG = 1009;

/** Options for the app WebSocketServer (server.js). */
export const WS_SERVER_OPTIONS = Object.freeze({
  noServer: true,
  maxPayload: WS_MAX_PAYLOAD_BYTES,
});

export function messageByteLength(data) {
  if (data == null) return 0;
  if (typeof data === 'string') return Buffer.byteLength(data);
  if (Array.isArray(data)) return data.reduce((sum, part) => sum + messageByteLength(part), 0);
  if (typeof data.byteLength === 'number') return data.byteLength;
  return 0;
}

/** Concurrent-socket counter per client address. */
export function createConnectionLimiter({ maxPerIp = WS_MAX_CONNECTIONS_PER_IP } = {}) {
  const counts = new Map();
  return {
    tryAcquire(ip) {
      const key = String(ip || 'unknown');
      const current = counts.get(key) || 0;
      if (current >= maxPerIp) return false;
      counts.set(key, current + 1);
      return true;
    },
    release(ip) {
      const key = String(ip || 'unknown');
      const current = counts.get(key) || 0;
      if (current <= 1) counts.delete(key);
      else counts.set(key, current - 1);
    },
    count(ip) {
      return counts.get(String(ip || 'unknown')) || 0;
    },
  };
}

/**
 * Messages that arrive while the connection handler is still initialising.
 * push() returns 'queued', 'dropped' (message-count cap — the long-standing
 * behaviour) or 'overflow' (byte cap — the caller closes the socket).
 */
export function createPreAuthQueue({
  maxMessages = WS_PRE_AUTH_QUEUE_MAX_MESSAGES,
  maxBytes = WS_PRE_AUTH_QUEUE_MAX_BYTES,
} = {}) {
  const items = [];
  let bytes = 0;
  return {
    push(data) {
      const size = messageByteLength(data);
      if (bytes + size > maxBytes) return 'overflow';
      if (items.length >= maxMessages) return 'dropped';
      items.push(data);
      bytes += size;
      return 'queued';
    },
    drain() {
      const drained = items.splice(0, items.length);
      bytes = 0;
      return drained;
    },
    get bytes() {
      return bytes;
    },
    get length() {
      return items.length;
    },
  };
}
