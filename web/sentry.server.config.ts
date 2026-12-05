import * as Sentry from '@sentry/nextjs';

const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN || '';

// Loud-fail at startup if running production without a DSN — the previous
// silent-disable meant the operator could deploy with no error reporting
// and only discover it after a real incident.
if (process.env.NODE_ENV === 'production' && !SENTRY_DSN) {
  // eslint-disable-next-line no-console
  console.error(
    '[Sentry] NEXT_PUBLIC_SENTRY_DSN is not set on the server — runtime errors are NOT being captured.',
  );
}

Sentry.init({
  dsn: SENTRY_DSN,

  // Only enable in production with a DSN configured.
  enabled: process.env.NODE_ENV === 'production' && !!SENTRY_DSN,

  // Performance monitoring
  tracesSampleRate: 0.2, // 20% of server transactions

  // Environment tagging
  environment: process.env.NODE_ENV || 'development',
  release: process.env.NEXT_PUBLIC_APP_VERSION || 'dev',

  // Don't send PII
  sendDefaultPii: false,

  // Filter noise: Next.js control-flow "errors" (notFound(), redirect()) and
  // benign client-socket terminations are not actionable and would burn quota.
  ignoreErrors: [
    'NEXT_NOT_FOUND',
    'NEXT_REDIRECT',
    'DYNAMIC_SERVER_USAGE',
    'ECONNRESET',
    'AbortError',
  ],

  // Tag with app context
  initialScope: {
    tags: {
      app: 'codebase-server',
    },
  },
});
