import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Constant-time equality for caller-presented secrets. Both sides are hashed
 * first so inputs of different lengths compare in the same time too. Empty
 * and non-string values never match.
 */
export function safeEqual(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false;
  if (!presented || !expected) return false;
  const a = createHash('sha256').update(presented).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}
