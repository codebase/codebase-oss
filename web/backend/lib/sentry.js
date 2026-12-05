/**
 * Sentry integration for Express backend
 *
 * Usage: import and call initSentry() before routes, then sentryErrorHandler() after.
 * Sentry is optional — if @sentry/node is not installed, all exports are safe no-ops.
 */
import { createLogger } from '../lib/logger.js';
import { env, isProd } from '../lib/env.js';

const log = createLogger('Sentry');

let Sentry = null;
let initialized = false;

async function loadSentry() {
  if (Sentry) return Sentry;
  try {
    Sentry = await import('@sentry/node');
    return Sentry;
  } catch {
    return null;
  }
}

const SECRET_HEADERS = [
  'authorization', 'proxy-authorization', 'cookie', 'set-cookie',
  'x-api-key', 'x-admin-token', 'x-internal-auth', 'x-qa-token',
];

/**
 * Strip what must never leave the server from an event: credential headers,
 * cookies, the query string (preview tokens, OAuth codes, keys) and the body
 * (prompts, secrets being saved).
 */
export function scrubSentryEvent(event) {
  const request = event?.request;
  if (!request) return event;
  if (request.headers) {
    for (const name of Object.keys(request.headers)) {
      if (SECRET_HEADERS.includes(name.toLowerCase())) delete request.headers[name];
    }
  }
  delete request.query_string;
  delete request.cookies;
  delete request.data;
  if (typeof request.url === 'string') request.url = request.url.split('?')[0];
  return event;
}

/**
 * Initialize Sentry for the Express backend
 */
export async function initSentry() {
  const dsn = env.SENTRY_DSN;

  if (!dsn || !isProd) {
    log.debug('Sentry disabled (no DSN or not production)');
    return;
  }

  if (initialized) return;

  const sentry = await loadSentry();
  if (!sentry) {
    log.warn('Sentry DSN set but @sentry/node not installed — skipping');
    return;
  }

  sentry.init({
    dsn,
    environment: env.NODE_ENV,
    release: env.APP_VERSION || 'dev',

    // Performance
    tracesSampleRate: 0.2,

    // Don't send PII
    sendDefaultPii: false,

    // Drop noise that is not actionable and would burn Sentry quota:
    //   - AbortError: intentional cancellation (idle timeout, user stop)
    //   - ECONNRESET/EPIPE: client disconnected mid-response
    //   - 4xx request-abort chatter from streaming WS handlers
    ignoreErrors: [
      'AbortError',
      'ECONNRESET',
      'EPIPE',
      'ERR_STREAM_PREMATURE_CLOSE',
    ],

    // Integration configuration
    integrations: [
      sentry.httpIntegration(),
      sentry.expressIntegration(),
    ],

    // Filter before sending
    beforeSend(event) {
      // Don't send development errors
      if (!isProd) return null;
      return scrubSentryEvent(event);
    },

    // Tag with app context
    initialScope: {
      tags: {
        app: 'codebase-backend',
        service: 'express',
      },
    },
  });

  initialized = true;
  log.info('Sentry initialized for backend');
}

/**
 * Middleware to attach session context to Sentry scope
 * Call this BEFORE routes
 */
export function sentryRequestMiddleware(req, res, next) {
  if (!initialized || !Sentry) return next();

  Sentry.withScope((scope) => {
    const sessionId = req.query?.sessionId || req.body?.sessionId;
    if (sessionId) {
      scope.setTag('session_id', sessionId);
    }

    if (req.user?.id) {
      scope.setUser({ id: req.user.id });
    }

    next();
  });
}

/**
 * Error handler middleware — must be registered AFTER all routes.
 * Returns a standard Express error-handler (err, req, res, next).
 */
export function sentryErrorHandler() {
  if (!initialized || !Sentry) {
    return (err, req, res, next) => next(err);
  }

  // Sentry.expressErrorHandler() returns (err, req, res, next) middleware
  if (typeof Sentry.expressErrorHandler === 'function') {
    return Sentry.expressErrorHandler();
  }

  // Fallback: manual capture + pass-through
  return (err, req, res, next) => {
    Sentry.captureException(err);
    next(err);
  };
}

/**
 * Capture an error manually with context
 */
export function captureError(error, context = {}) {
  if (!initialized || !Sentry) {
    log.error('Uncaptured error (Sentry disabled)', { error: error.message, ...context });
    return;
  }

  Sentry.withScope((scope) => {
    Object.entries(context).forEach(([key, value]) => {
      scope.setExtra(key, value);
    });
    Sentry.captureException(error);
  });
}

/**
 * Capture a message with context
 */
export function captureMessage(message, level = 'info', context = {}) {
  if (!initialized || !Sentry) return;

  Sentry.withScope((scope) => {
    Object.entries(context).forEach(([key, value]) => {
      scope.setExtra(key, value);
    });
    Sentry.captureMessage(message, level);
  });
}
