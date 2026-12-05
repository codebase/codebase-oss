/**
 * Outbound WebSocket message queue (B-8 / Q-3).
 *
 * `trySend` is the default path and never buffers: a send reported as failed
 * is never delivered later. Only callers that opt in via `enqueueOrSend`
 * (idempotent messages such as comment broadcasts) are buffered while the
 * socket reconnects; the queue is flushed from the ws `onopen` handler.
 *
 * Kept as a plain class (no React) so unit tests can drive it without
 * rendering the full useWebSocket hook, which wires ~40 workspace setters.
 */

export interface Sendable {
  readyState: number;
  send(payload: string): void;
}

export class OutboundQueue {
  private queue: Array<{ payload: string; sessionId: string }> = [];
  private maxSize: number;

  constructor(maxSize = 200) {
    this.maxSize = maxSize;
  }

  /**
   * Send now or report failure. Never queues: a caller told "not sent" must
   * be able to trust that the payload will not arrive later (a replayed
   * build message after the user already retried is a double charge).
   */
  trySend(ws: Sendable | null, payload: string): boolean {
    if (!ws || ws.readyState !== 1 /* OPEN */) return false;
    try {
      ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * For explicitly idempotent messages only: send now, otherwise enqueue for
   * the next flush and tell the caller it was queued. The payload is tagged
   * with the session it was written for so it can never land in another one.
   */
  enqueueOrSend(ws: Sendable | null, payload: string, sessionId: string): 'sent' | 'queued' {
    if (this.trySend(ws, payload)) return 'sent';
    if (this.queue.length >= this.maxSize) {
      this.queue.shift();
    }
    this.queue.push({ payload, sessionId });
    return 'queued';
  }

  /**
   * Flush queued payloads written for `sessionId` into the socket bound to
   * it. Payloads for any other session were written before a switch and are
   * dropped. Best-effort.
   */
  flush(ws: Sendable | null, sessionId: string): number {
    if (!ws || ws.readyState !== 1) return 0;
    let sent = 0;
    const pending = this.queue.filter((entry) => entry.sessionId === sessionId);
    this.queue = [];
    for (const entry of pending) {
      try {
        ws.send(entry.payload);
        sent += 1;
      } catch {
        // Socket closed mid-flush — requeue for next connection
        this.queue.push(entry);
      }
    }
    return sent;
  }

  size(): number {
    return this.queue.length;
  }

  clear(): void {
    this.queue = [];
  }
}
