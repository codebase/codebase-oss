/**
 * Structured Logger (Q-28)
 *
 * JSON-per-line output with level filtering, bound child loggers, and
 * AsyncLocalStorage-based request context so sessionId/correlationId/userId
 * flow automatically through the async call chain.
 *
 * Usage:
 *   import { createLogger, withRequestContext } from '../lib/logger.js';
 *   const log = createLogger('StreamProcessor');
 *   log.info('Build started', { model });
 *
 *   // Child logger with bound context (merged into every entry):
 *   const sessionLog = log.child({ sessionId, correlationId });
 *   sessionLog.error('Build failed', { error: err.message });
 *
 *   // Ambient request context (e.g. HTTP/WS handler):
 *   withRequestContext({ correlationId, sessionId, userId }, () => { ... });
 */

import { AsyncLocalStorage } from 'async_hooks';
import { env } from './env.js';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const DEFAULT_LEVEL = 'info';

function resolveLevel() {
  return LEVELS[env.LOG_LEVEL] ?? LEVELS[DEFAULT_LEVEL];
}

const LOG_FORMAT = env.LOG_FORMAT; // 'json' or 'text'

const requestStore = new AsyncLocalStorage();

/**
 * Run `fn` with ambient request context. Nested calls merge contexts,
 * with inner fields overriding outer ones for matching keys.
 */
export function withRequestContext(context, fn) {
  const parent = requestStore.getStore() || {};
  const merged = { ...parent, ...(context || {}) };
  return requestStore.run(merged, fn);
}

export function getRequestContext() {
  return requestStore.getStore() || null;
}

function formatEntry(level, module, message, meta, boundContext) {
  const ambient = requestStore.getStore() || {};
  // Precedence: ambient < bound child < per-call meta.
  const entry = {
    ts: new Date().toISOString(),
    level,
    module,
    msg: message,
    ...ambient,
    ...(boundContext || {}),
    ...(meta || {}),
  };

  if (LOG_FORMAT === 'text') {
    const ctxKeys = Object.keys(entry).filter(
      (k) => k !== 'ts' && k !== 'level' && k !== 'module' && k !== 'msg',
    );
    const ctxStr = ctxKeys.length
      ? ' ' + JSON.stringify(Object.fromEntries(ctxKeys.map((k) => [k, entry[k]])))
      : '';
    return `${entry.ts} [${level.toUpperCase()}] [${module}] ${message}${ctxStr}`;
  }

  return JSON.stringify(entry);
}

function emit(level, module, message, meta, boundContext) {
  const threshold = resolveLevel();
  if (LEVELS[level] < threshold) return;
  const line = formatEntry(level, module, message, meta, boundContext);
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

function buildLogger(module, boundContext) {
  const ctx = boundContext || {};
  return {
    info(message, meta = {}) { emit('info', module, message, meta, ctx); },
    warn(message, meta = {}) { emit('warn', module, message, meta, ctx); },
    error(message, meta = {}) { emit('error', module, message, meta, ctx); },
    debug(message, meta = {}) { emit('debug', module, message, meta, ctx); },
    /** Bind additional context; returns a new logger that merges it into every call. */
    child(extraContext = {}) {
      return buildLogger(module, { ...ctx, ...extraContext });
    },
  };
}

export function createLogger(module) {
  return buildLogger(module, {});
}
