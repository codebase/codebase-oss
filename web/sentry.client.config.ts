import * as Sentry from '@sentry/nextjs';

const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN || '';

// Make missing DSN loud in production. The previous behaviour silently
// disabled Sentry whenever NEXT_PUBLIC_SENTRY_DSN was unset, so a
// misconfigured prod ran completely blind to user-facing errors.
if (process.env.NODE_ENV === 'production' && !SENTRY_DSN && typeof window !== 'undefined') {
  // eslint-disable-next-line no-console
  console.error(
    '[Sentry] NEXT_PUBLIC_SENTRY_DSN is not set — runtime errors are NOT being captured.',
  );
}

Sentry.init({
  dsn: SENTRY_DSN,

  // Only enable in production with a DSN configured.
  enabled: process.env.NODE_ENV === 'production' && !!SENTRY_DSN,

  // Performance monitoring
  tracesSampleRate: 0.1, // 10% of transactions
  
  // Session replay (captures user interactions on errors)
  replaysSessionSampleRate: 0, // Don't record normal sessions
  replaysOnErrorSampleRate: 1.0, // Record 100% of sessions with errors

  // Environment tagging
  environment: process.env.NODE_ENV || 'development',
  release: process.env.NEXT_PUBLIC_APP_VERSION || 'dev',

  // Filter out noisy errors
  ignoreErrors: [
    // Browser extensions
    'ResizeObserver loop limit exceeded',
    'ResizeObserver loop completed with undelivered notifications',
    // Network errors that aren't actionable
    'Failed to fetch',
    'Load failed',
    'NetworkError',
    // WalletConnect noise
    'User rejected',
    'user rejected transaction',
  ],

  // Don't send PII
  sendDefaultPii: false,

  // Tag with app context
  initialScope: {
    tags: {
      app: 'codebase-frontend',
    },
  },
});
