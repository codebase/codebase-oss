/**
 * What the workspace socket does after the server closes it.
 *
 * Two close codes are the server refusing this client, not a flaky network,
 * and retrying on the normal 1s→30s schedule makes both worse:
 *  - 4429: too many connections from this IP. Back off hard (5s doubling to
 *    60s) and let the existing connections drain.
 *  - 4403: the anonymous identity was refused. No retry will change that;
 *    signing in will, so stop and ask for it.
 */
export const WS_CLOSE_TOO_MANY_CONNECTIONS = 4429;
export const WS_CLOSE_IDENTITY_REFUSED = 4403;

const RATE_LIMIT_BASE_MS = 5_000;
const RATE_LIMIT_CAP_MS = 60_000;
const DEFAULT_CAP_MS = 30_000;

export type WsReconnectPlan =
  | { action: 'retry'; delayMs: number; rateLimited: boolean }
  | { action: 'stop'; reason: 'identity-refused' };

/** `attempt` is the 1-based count of consecutive failed connections. */
export function wsReconnectPlan(code: number, attempt: number): WsReconnectPlan {
  const n = Math.max(1, attempt);
  if (code === WS_CLOSE_IDENTITY_REFUSED) return { action: 'stop', reason: 'identity-refused' };
  if (code === WS_CLOSE_TOO_MANY_CONNECTIONS) {
    return { action: 'retry', delayMs: Math.min(RATE_LIMIT_BASE_MS * 2 ** (n - 1), RATE_LIMIT_CAP_MS), rateLimited: true };
  }
  return { action: 'retry', delayMs: Math.min(1_000 * 2 ** n, DEFAULT_CAP_MS), rateLimited: false };
}
