/**
 * Health Check Route (Q-29)
 *
 * GET /health             — aggregate status with Convex + LLM probes.
 * GET /health/convex      — Convex-only detail (legacy).
 */
import { Router } from 'express';
import { clientIp } from '../lib/clientIp.js';
import { isConvexAvailable } from '../lib/convexClient.js';
import { runHealthChecks } from '../lib/healthChecks.js';
import {
  beginBuildDrain,
  endBuildDrain,
  getBuildDrainState,
} from '../agent/buildDrainState.js';
import { getBuildQueueStats as getNativeBuildQueueStats } from '../agent/nativeStreamProcessor.js';
import { getBuildQueueStats as getRedisBuildQueueStats } from '../lib/buildQueue.js';

const router = Router();

const startedAt = Date.now();
const VERSION = process.env.APP_VERSION || process.env.npm_package_version || '1.0.0';

// The edge proxy runs on this host, so a request it forwarded from the
// internet also arrives from 127.0.0.1; any forwarding header marks it as
// external. The deploy script's plain loopback curl sends none of them.
const PROXY_HOP_HEADERS = ['x-forwarded-for', 'x-forwarded-host', 'x-real-ip', 'forwarded', 'cf-connecting-ip'];

function isLoopback(req) {
  const address = req.socket?.remoteAddress || '';
  if (address !== '127.0.0.1' && address !== '::1' && address !== '::ffff:127.0.0.1') return false;
  return !PROXY_HOP_HEADERS.some((name) => req.headers?.[name] !== undefined);
}

async function deploymentDrainStatus() {
  const native = getNativeBuildQueueStats();
  let redis;
  try {
    redis = await getRedisBuildQueueStats();
  } catch (error) {
    redis = { error: error.message };
  }
  const redisBusy = redis.error
    ? true
    : Number(redis.active || 0) + Number(redis.waiting || 0) > 0;
  const busy = native.active + native.pending > 0 || redisBusy;

  return {
    ...getBuildDrainState(),
    drained: !busy,
    queues: { native, redis },
  };
}

// Process liveness is deliberately independent from Convex and provider
// readiness. CI and orchestrators use this endpoint to know the HTTP server is
// accepting traffic; /health remains the aggregate dependency report.
// The client IP exactly as rate limits and the free-build cap see it. Lets an
// operator prove the edge forwards the real visitor address (a caller only
// ever learns their own IP). Unauthenticated and never cached.
router.get('/health/whoami', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ip: clientIp(req) });
});

router.get('/health/live', (_req, res) => {
  res.json({
    status: 'ok',
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    version: VERSION,
    timestamp: new Date().toISOString(),
  });
});

// Deployment control is intentionally loopback-only. The release activator
// uses it to stop new admissions and wait for in-flight builds before PM2 is
// restarted; it must never become a public administrative API.
router.post('/health/deployment-drain', async (req, res) => {
  if (!isLoopback(req)) return res.status(404).end();
  beginBuildDrain();
  return res.json(await deploymentDrainStatus());
});

router.get('/health/deployment-drain', async (req, res) => {
  if (!isLoopback(req)) return res.status(404).end();
  return res.json(await deploymentDrainStatus());
});

router.delete('/health/deployment-drain', (req, res) => {
  if (!isLoopback(req)) return res.status(404).end();
  return res.json(endBuildDrain());
});

router.get('/health', async (req, res) => {
  const { status, checks } = await runHealthChecks();
  const body = {
    status,
    checks,
    uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
    version: VERSION,
    timestamp: new Date().toISOString(),
  };
  const httpStatus = status === 'down' ? 503 : 200;
  res.status(httpStatus).json(body);
});

/**
 * Convex health check — verifies connectivity and basic query latency.
 */
router.get('/health/convex', async (req, res) => {
  try {
    const result = await isConvexAvailable();
    res.json({
      status: result.available ? 'ok' : 'unavailable',
      latencyMs: result.latencyMs ?? null,
      dataSource: 'convex',
      cached: result.cached ?? false,
      error: result.error ?? null,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      status: 'error',
      error: err.message,
      dataSource: 'convex',
      timestamp: new Date().toISOString(),
    });
  }
});

export default router;
