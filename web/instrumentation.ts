/**
 * Next.js instrumentation hook — loads Sentry on the server and edge runtimes.
 * @sentry/nextjs auto-injects the client config via withSentryConfig in next.config.ts.
 * This file handles the server and edge surfaces for App Router.
 */
export async function register() {
  // Fail loud at boot if the deploy is missing critical config (B13). Only the
  // Node server runtime has the full env; skip the Edge pass.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateServerEnv } = await import('./lib/envValidation');
    validateServerEnv();
  }

  // Only load Sentry when it would actually report. sentry.server.config gates
  // `enabled` on production + DSN, so importing it in dev does nothing except
  // pull @sentry/node -> @opentelemetry/instrumentation -> @prisma/instrumentation
  // into the server bundle, which floods every dev compile with webpack's
  // "Critical dependency: the request of a dependency is an expression" warnings.
  // Mirror next.config.ts's SHOULD_INSTRUMENT so opt-in (SENTRY_INSTRUMENT=true)
  // still works for testing instrumentation locally.
  const shouldInstrument =
    process.env.SENTRY_INSTRUMENT === 'true' ||
    (process.env.NODE_ENV === 'production' && process.env.SENTRY_INSTRUMENT !== 'false');

  if (shouldInstrument && process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }

  // Edge runtime Sentry init disabled — module load triggered
  // `EvalError: Code generation from strings disallowed` under the Edge
  // V8 isolate's CSP, which also deadlocks the production webpack build
  // at ~4.76 MB into the trace. Node-side Sentry still captures server-
  // component / API errors; the Edge surface (middleware) goes
  // uninstrumented until upstream ships a dynamic-code-free Edge build.
}
