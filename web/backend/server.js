/**
 * Codebase Backend Server
 *
 * Slim entrypoint — imports app, attaches routes + WebSocket, starts listening.
 */
// Host git must ignore project .git/config command hooks before anything spawns it.
import './lib/gitHardeningInit.js';
// env.js must be the first non-stdlib import — it loads dotenv and validates
// process.env before any other module that reads it (sentry.js, etc.).
import { env, isProd } from './lib/env.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLogger } from './lib/logger.js';
import { sanitizePreviewRequestHeaders } from './routes/preview/proxyHelpers.js';
import { isPreviewHostRequest } from './lib/previewAccess.js';
import { cleanupOrphanedPreviewContainers } from './services/previewSandbox.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Initialize Sentry early (before routes load so all errors are captured)
import { initSentry, sentryRequestMiddleware, sentryErrorHandler, captureError, captureMessage } from './lib/sentry.js';
import { isConfigured as isDiscordConfigured } from './services/discordAlerts.js';
await initSentry();

// Suppress AbortError rejections from idle-timeout aborts — these are intentional
// and already handled in the build stream's catch block. Everything else is
// forwarded to Sentry so stderr-only errors are no longer invisible in prod.
process.on('unhandledRejection', (reason) => {
  if (reason?.name === 'AbortError' || reason?.code === 'ABORT_ERR') return;
  console.error('Unhandled rejection:', reason);
  const err = reason instanceof Error ? reason : new Error(String(reason));
  captureError(err, { surface: 'unhandledRejection' });
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
  captureError(err, { surface: 'uncaughtException' });
});

import http from 'http';
import { WebSocketServer } from 'ws';

import app from './app.js';
import { projectService } from './services/projectService.js';
import { attachWsHandler } from './ws/handler.js';
import { sessions } from './agent/sessionManager.js';
import { stopAll as stopAllServers, getServerBasePath, getServerPort, touchServer } from './services/processManager.js';
import { closeRedis } from './lib/redis.js';

const log = createLogger('Server');
import { registerBuildProcessor, closeBuildQueue } from './lib/buildQueue.js';

// Routes (only file-serving and complex routes — JSON CRUD is handled by tRPC)
import authRoutes from './routes/auth.js';
import pushRoutes from './routes/push.js';
import emailRoutes from './routes/email.js';
import waitlistRoutes from './routes/waitlist.js';
import projectRoutes, { authorizePreviewUpgrade } from './routes/projects.js';
import agentApiRoutes from './routes/agentApi.js';
import galleryPreviewRoutes from './routes/galleryPreview.js';
import oauthRoutes from './routes/oauth.js';
import mcpOauthRoutes from './routes/mcpOauth.js';
import inferenceRoutes from './routes/inference.js';
import cliProjectRoutes from './routes/cliProjects.js';
import cliAssetsRoutes from './routes/cliAssets.js';
import accountSettingsRoutes from './routes/accountSettings.js';
import healthRoutes from './routes/health.js';
import adminDashboardRoutes from './routes/adminDashboard.js';
import sessionRoutes from './routes/sessions.js';
import favoritesRoutes from './routes/favorites.js';
import referralRoutes from './routes/referrals.js';
import deployOauthRoutes from './routes/deployOauth.js';
import deployRoutes from './routes/deploy.js';
import costEstimateRoutes from './routes/costEstimate.js';
import billingRoutes from './routes/billing.js';
import credentialRoutes from './routes/credentials.js';
import domainRoutes from './routes/domains.js';
import enhancePromptRoutes from './routes/enhancePrompt.js';
import previewSnapshotRoutes from './routes/previewSnapshot.js';
import publishedAnalyticsRoutes from './routes/publishedAnalytics.js';
import workspaceRoutes from './routes/workspace.js';
import apiDocsRoutes from './routes/apiDocs.js';
import appApiProxyRoutes from './routes/appApiProxy.js';
import uploadsRoutes from './routes/uploads.js';
import v1Routes from './routes/v1/index.js';
import mcpRoutes from './routes/mcp.js';
import skillsRoutes from './routes/skills.js';
import glueRoutes from './routes/glue.js';
import projectSecretsRoutes from './routes/projectSecrets.js';
import { assertShellSandboxAvailable } from './agent/agentShellSandbox.js';
import { startProviderHealthMonitor, stopProviderHealthMonitor } from './services/providerHealthMonitor.js';
import { startHealthMonitor, stopHealthMonitor } from './lib/healthChecks.js';
import { isOpsDigestEnabled, startOpsDigestScheduler, stopOpsDigestScheduler } from './services/opsDigest.js';
import {
  startRoutingReceiptOutboxSweeper,
  stopRoutingReceiptOutboxSweeper,
} from './agent/routingReceiptStore.js';

// tRPC
import { createExpressMiddleware } from '@trpc/server/adapters/express';
import { appRouter } from './dist/trpc/routers/index.js';
import { createContext } from './dist/trpc/context.js';
import { WS_SERVER_OPTIONS } from './ws/connectionLimits.js';

// Register tRPC (runs alongside old routes during migration)
app.use('/trpc', createExpressMiddleware({
  router: appRouter,
  createContext,
}));

// Sentry request context (attach session/user IDs to error reports)
app.use(sentryRequestMiddleware);

// Register routes (file-serving + auth + agent API — tRPC handles the rest)
app.use(healthRoutes);
app.use(adminDashboardRoutes);
app.use(authRoutes);
app.use(pushRoutes);
app.use(emailRoutes);
app.use(waitlistRoutes);
// Connector OAuth first: it answers mcp_ clients on /oauth/token and passes the rest on.
app.use(mcpOauthRoutes);
app.use(oauthRoutes);
app.use(inferenceRoutes);
app.use(cliProjectRoutes);
app.use(cliAssetsRoutes);
app.use(accountSettingsRoutes);
app.use(projectRoutes);
app.use(appApiProxyRoutes);
app.use(uploadsRoutes);
app.use(agentApiRoutes);
app.use(galleryPreviewRoutes);
app.use(sessionRoutes);
app.use(favoritesRoutes);
if (env.AFFILIATE_ENABLED === true) {
  app.use(referralRoutes);
}
app.use(deployOauthRoutes);
app.use(deployRoutes);
app.use(costEstimateRoutes);
app.use(billingRoutes);
app.use(credentialRoutes);
app.use(domainRoutes);
app.use(enhancePromptRoutes);
app.use(previewSnapshotRoutes);
app.use(publishedAnalyticsRoutes);
app.use(workspaceRoutes);

// Q-79: Swagger UI + versioned REST API
app.use(apiDocsRoutes);
app.use(v1Routes);
// Hosted MCP: tools call the v1 routes above over loopback.
app.use(mcpRoutes);
app.use(skillsRoutes);
app.use(glueRoutes);
app.use(projectSecretsRoutes);

// Sentry error handler — must be registered after all routes so it captures
// unhandled exceptions from any of them before the generic error handler fires.
app.use(sentryErrorHandler());

// Create HTTP server and WebSocket
const server = http.createServer(app);
// noServer: we route upgrades ourselves (below). Binding the WSS to path:'/ws'
// used to reject EVERY other upgrade with 400 — including the Next.js dev HMR
// socket (/preview/:id/_next/webpack-hmr), which spammed red console errors on
// every scaffold-next preview even though the page rendered fine. We now proxy
// preview sockets to the project's dev server so HMR works and the console is clean.
// WS_SERVER_OPTIONS also caps maxPayload (ws defaults to 100 MiB per frame).
const wss = new WebSocketServer(WS_SERVER_OPTIONS);

// Attach Codex-powered WS handler
attachWsHandler(wss);

/** Proxy a websocket upgrade for /preview/:id/* to that project's dev server. */
function proxyPreviewUpgrade(req, socket, head, projectId) {
  const port = getServerPort(projectId);
  if (!port) { socket.destroy(); return; }
  touchServer(projectId); // preview traffic keeps the dev server alive
  const basePath = getServerBasePath(projectId);
  const devPath = basePath
    ? req.url
    : (req.url.replace(new RegExp(`^/preview/${projectId}`), '') || '/');
  const proxyReq = http.request({
    hostname: '127.0.0.1', port, path: devPath, method: req.method,
    // Same isolation as the HTTP proxy: the viewer's session must never
    // reach model-generated code (launch T0.1).
    headers: sanitizePreviewRequestHeaders(req.headers, port),
  });
  proxyReq.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
    const lines = [`HTTP/1.1 ${proxyRes.statusCode} ${proxyRes.statusMessage}`];
    for (const [k, v] of Object.entries(proxyRes.headers)) {
      for (const val of [].concat(v)) lines.push(`${k}: ${val}`);
    }
    socket.write(lines.join('\r\n') + '\r\n\r\n');
    if (proxyHead?.length) proxySocket.unshift(proxyHead);
    proxySocket.pipe(socket);
    socket.pipe(proxySocket);
    proxySocket.on('error', () => socket.destroy());
    socket.on('error', () => proxySocket.destroy());
  });
  proxyReq.on('error', () => socket.destroy());
  proxyReq.end();
}

function decodeURIComponentSafe(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

// Single upgrade router: the app socket vs preview dev-server sockets.
server.on('upgrade', (req, socket, head) => {
  let pathname = '/';
  try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { /* keep default */ }
  // Generated code on a preview origin never gets the platform socket.
  if (pathname === '/ws' && !isPreviewHostRequest(req)) {
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    return;
  }
  const m = pathname.match(/^\/preview\/([^/]+)/);
  if (m) {
    authorizePreviewUpgrade(req, decodeURIComponentSafe(m[1]))
      .then((allowed) => (allowed ? proxyPreviewUpgrade(req, socket, head, m[1]) : socket.destroy()))
      .catch(() => socket.destroy());
    return;
  }
  socket.destroy();
});

// Initialize services and start
async function start() {
  try {
    log.info('Initializing server components...');
    // Alerting has to exist before anything worth alerting on. An unset
    // webhook used to mean every operational alert vanished without a
    // trace (launch T1.6). Not fatal — a deploy must not brick on it — but
    // loud in the log and in Sentry so it is fixed the same day.
    if (isProd && !isDiscordConfigured()) {
      log.error('DISCORD_ALERTS_WEBHOOK_URL is not set: operational alerts (queue, disk, billing) will not reach anyone');
      captureMessage('Operational alerting unconfigured in production', 'error', { surface: 'boot' });
    }
    cleanupOrphanedPreviewContainers();
    await projectService.initialize();
    startRoutingReceiptOutboxSweeper();
    log.info('All server components initialized');

    // Register BullMQ build processor (uses same in-process handler for now)
    registerBuildProcessor(async (job, { signal } = {}) => {
      const { runBuildTurn } = await import('./agent/nativeStreamProcessor.js');
      const { createSessionBuildEventSink } = await import('./agent/buildEventSink.js');
      const { getSession, restoreSession } = await import('./agent/sessionManager.js');
      let session = getSession(job.data.sessionId);
      if (!session && job.data.userId) {
        const restored = await restoreSession(job.data.sessionId, job.data.userId);
        session = restored?.entry || null;
      }
      if (!session) throw new Error(`Session ${job.data.sessionId} not found`);
      // A Create → workspace navigation can briefly leave the closing socket
      // first in the Set. Broadcast build events to every currently-open
      // session client so the live page cannot miss a terminal gate/failure.
      // With no clients this sink is a safe no-op and headless builds continue.
      await runBuildTurn(job.data.prompt, session, createSessionBuildEventSink(session), {
        trafficClass: job.data.trafficClass,
        signal,
      });
      const status = session.lastBuildOutcome?.status;
      return { success: status === 'completed', status };
    });

    // Keep builds that queued while the previous instance drained: the
    // processor above restores each job's session from persistence, so they
    // run here instead of being deleted.
    try {
      const { resumeWaitingBuilds } = await import('./lib/buildQueue.js');
      await resumeWaitingBuilds();
    } catch (resumeErr) {
      log.warn('Build queue resume check failed (non-fatal)', { error: resumeErr.message });
    }

    log.info('Build queue processor registered');
    // Surface the agent shell tool's isolation state at boot. Advisory only —
    // the per-command guard in toolHandlers is the enforcement and re-probes on
    // a TTL, so it recovers on its own. Exiting here would take down auth,
    // billing and previews over one tool's transient docker timeout, and would
    // make the on-call remedy "waive isolation". bd code-yk5s.
    const sandboxVerdict = assertShellSandboxAvailable();
    if (!sandboxVerdict.ok) {
      log.error('agent_shell_sandbox.unavailable', {
        reason: sandboxVerdict.reason,
        impact: 'the shell tool will refuse every command until this is resolved',
        remedy: 'start docker and create the sandbox network',
      });
    } else {
      log.info('agent_shell_sandbox.boot', {
        enforced: sandboxVerdict.enforced,
        reason: sandboxVerdict.reason,
      });
    }

    startProviderHealthMonitor();
    // Runs the /health dependency checks every minute so Discord ops alerts
    // (queue, disk, Convex, build failure rate) fire without an outside poller.
    startHealthMonitor();
    // Monday 09:00 UTC roll-up to Discord; a Redis lock keeps one instance posting.
    if (isOpsDigestEnabled()) startOpsDigestScheduler();
  } catch (error) {
    console.error('Failed to initialize server components:', error);
    process.exit(1);
  }

  const PORT = env.PORT;
  const HOST = env.HOST;

  server.listen(PORT, HOST, () => {
    const publicHost = env.PUBLIC_BACKEND_HOST || 'localhost';
    const isHttps = isProd || publicHost !== 'localhost';
    const httpProto = isHttps ? 'https' : 'http';
    const wsProto = isHttps ? 'wss' : 'ws';

    log.info(`Server ready — HTTP: ${httpProto}://${publicHost}:${PORT}  WS: ${wsProto}://${publicHost}:${PORT}/ws`);
  });
}

start();

// Graceful shutdown handler
async function gracefulShutdown(signal) {
  log.info(`${signal} received, shutting down...`);
  try {
    // Abort all running builds on shutdown
    for (const [id, entry] of sessions) {
      if (entry.abortController) {
        entry.abortController.abort();
        log.info(`Aborted running build: ${id}`);
      }
    }
    await stopAllServers();
    stopProviderHealthMonitor();
    stopHealthMonitor();
    stopOpsDigestScheduler();
    stopRoutingReceiptOutboxSweeper();
    await closeBuildQueue();
    await closeRedis();
  } catch (error) {
    console.error('Error during shutdown:', error);
  }
  server.close(() => {
    log.info('Server closed');
    process.exit(0);
  });
  // Force exit after 10s if server.close() hangs
  setTimeout(() => {
    console.error('Forced shutdown after timeout');
    process.exit(1);
  }, 10_000);
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
