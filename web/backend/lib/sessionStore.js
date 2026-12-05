/**
 * Redis Session Store — fast session index and state cache.
 *
 * Works alongside disk persistence (.codebase-metadata.json).
 * Redis is the fast lookup layer; disk is the source of truth.
 *
 * Keys:
 *   session:{sessionId}       → JSON session metadata (userId, projectId, model, state, etc.)
 *   sessions:user:{userId}    → Set of sessionIds belonging to this user
 *   session:{sessionId}:alive → TTL key for expiry detection
 */
import { getRedisClient } from './redis.js';
import { createLogger } from './logger.js';

const log = createLogger('SessionStore');

const SESSION_TTL = 24 * 60 * 60; // 24 hours
const KEY_PREFIX = 'cb:';

function sessionKey(sessionId) { return `${KEY_PREFIX}session:${sessionId}`; }
function userSessionsKey(userId) { return `${KEY_PREFIX}sessions:user:${userId}`; }
function aliveKey(sessionId) { return `${KEY_PREFIX}session:${sessionId}:alive`; }

/**
 * Store session metadata in Redis.
 * Called after session creation and at key state transitions.
 */
export async function storeSession(sessionId, data) {
  try {
    const redis = getRedisClient();
    const serializable = {
      sessionId: data.sessionId,
      userId: data.userId,
      projectId: data.projectId,
      projectDir: data.projectDir,
      model: data.model,
      provider: data.provider,
      state: data.state,
      projectType: data.projectType,
      originalPrompt: data.originalPrompt,
      appName: data.appName || '',
      buildCount: data.buildCount || 0,
      published: data.published || false,
      lastActivity: data.lastActivity || Date.now(),
    };

    await redis.pipeline()
      .set(sessionKey(sessionId), JSON.stringify(serializable), 'EX', SESSION_TTL)
      .set(aliveKey(sessionId), '1', 'EX', SESSION_TTL)
      .sadd(userSessionsKey(data.userId), sessionId)
      .exec();

    log.debug('Session stored in Redis', { sessionId });
  } catch (err) {
    log.warn('Failed to store session in Redis', { sessionId, error: err.message });
  }
}

/**
 * Get session metadata from Redis.
 * Returns null if not found (caller should fall back to disk).
 */
export async function getSessionFromRedis(sessionId) {
  try {
    const redis = getRedisClient();
    const data = await redis.get(sessionKey(sessionId));
    return data ? JSON.parse(data) : null;
  } catch (err) {
    log.warn('Failed to get session from Redis', { sessionId, error: err.message });
    return null;
  }
}

/**
 * Get all session IDs for a user.
 */
export async function getUserSessionIds(userId) {
  try {
    const redis = getRedisClient();
    return await redis.smembers(userSessionsKey(userId));
  } catch (err) {
    log.warn('Failed to get user sessions from Redis', { userId, error: err.message });
    return [];
  }
}

/**
 * Remove a session from Redis.
 */
export async function removeSession(sessionId, userId) {
  try {
    const redis = getRedisClient();
    await redis.pipeline()
      .del(sessionKey(sessionId))
      .del(aliveKey(sessionId))
      .srem(userSessionsKey(userId), sessionId)
      .exec();
    log.debug('Session removed from Redis', { sessionId });
  } catch (err) {
    log.warn('Failed to remove session from Redis', { sessionId, error: err.message });
  }
}

/**
 * Touch session — refresh TTL.
 */
export async function touchSessionRedis(sessionId) {
  try {
    const redis = getRedisClient();
    await redis.pipeline()
      .expire(sessionKey(sessionId), SESSION_TTL)
      .set(aliveKey(sessionId), '1', 'EX', SESSION_TTL)
      .exec();
  } catch {
    // Non-critical — TTL will expire naturally
  }
}
