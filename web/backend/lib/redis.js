/**
 * Redis client — shared connection for sessions, caching, and pub/sub.
 *
 * Uses ioredis with automatic reconnection and error handling.
 * BullMQ creates its own connections internally.
 */
import Redis from 'ioredis';
import { createLogger } from './logger.js';
import { env } from './env.js';

const log = createLogger('Redis');

const REDIS_URL = env.REDIS_URL;

let client = null;

export function getRedisClient() {
  if (client) return client;

  client = new Redis(REDIS_URL, {
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck: true,
    retryStrategy(times) {
      const delay = Math.min(times * 200, 5000);
      log.warn('Redis reconnecting', { attempt: times, delayMs: delay });
      return delay;
    },
  });

  client.on('connect', () => log.info('Redis connected'));
  client.on('error', (err) => log.error('Redis error', { error: err.message }));
  client.on('close', () => log.warn('Redis connection closed'));

  return client;
}

/**
 * Redis connection config for BullMQ (it creates its own connections).
 */
export function getRedisConfig() {
  const url = new URL(REDIS_URL);
  return {
    host: url.hostname,
    port: parseInt(url.port || '6379'),
    password: decodeURIComponent(url.password || ''),
    maxRetriesPerRequest: null,
  };
}

/**
 * Graceful shutdown — close Redis connection.
 */
export async function closeRedis() {
  if (client) {
    await client.quit();
    client = null;
    log.info('Redis disconnected');
  }
}
