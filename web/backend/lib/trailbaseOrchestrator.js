/**
 * TrailBase Orchestrator — manages per-app TrailBase instances.
 *
 * Each generated app that needs a backend gets its own TrailBase process
 * with isolated SQLite storage. Instances are started on demand and
 * tracked in Redis for fast lookup.
 *
 * Architecture:
 *   - Local development can point at one Dockerized TrailBase sidecar.
 *   - Deployed environments point at their environment-specific TrailBase
 *     control plane, which provisions one instance per generated app.
 *   - Redis tracks: appId → { port, status, startedAt }
 */
import { getRedisClient } from './redis.js';
import { createLogger } from './logger.js';
import { env } from './env.js';
import { TrailbasePlatformError, isPlatformHttpStatus } from './backendCapability.js';

const log = createLogger('TrailBase');

const LOCAL_HOST_RE = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?)$/i;

const TRAILBASE_ENV_PRESETS = {
  local: {
    mode: 'single',
    host: '127.0.0.1',
    controlPort: '4000',
    controlBaseUrl: 'http://127.0.0.1:4000',
    publicBaseUrl: 'http://localhost:4000',
  },
  dev: {
    mode: 'control',
    host: 'trailbase-dev',
    controlPort: '9000',
    controlBaseUrl: 'http://trailbase-dev:9000',
    publicBaseUrl: 'https://dev.codebase.design/app-api',
  },
  production: {
    mode: 'control',
    host: 'trailbase-prod',
    controlPort: '9000',
    controlBaseUrl: 'http://trailbase-prod:9000',
    publicBaseUrl: 'https://codebase.design/app-api',
  },
};

function withoutTrailingSlash(value) {
  return String(value || '').replace(/\/+$/, '');
}

function joinUrl(base, pathname = '') {
  const normalizedBase = withoutTrailingSlash(base);
  if (!pathname) return normalizedBase;
  return `${normalizedBase}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
}

function originFrom(rawUrl) {
  if (!rawUrl) return null;
  try {
    return new URL(String(rawUrl)).origin;
  } catch {
    return null;
  }
}

function isLocalOrigin(origin) {
  if (!origin) return false;
  try {
    return LOCAL_HOST_RE.test(new URL(origin).hostname);
  } catch {
    return false;
  }
}

function publicBaseFromHost(rawEnv, controlPort, mode) {
  if (!rawEnv.TRAILBASE_PUBLIC_HOST) return null;
  const protocol = rawEnv.TRAILBASE_PUBLIC_PROTOCOL
    || (LOCAL_HOST_RE.test(String(rawEnv.TRAILBASE_PUBLIC_HOST).split(':')[0]) ? 'http' : 'https');
  const base = `${protocol}://${rawEnv.TRAILBASE_PUBLIC_HOST}`;
  return mode === 'single' ? base : `${base}/app-api`;
}

function normalizeTrailbaseEnvironment(rawEnv) {
  const normalize = (value) => {
    const key = String(value || '').trim().toLowerCase();
    if (!key) return null;
    if (['local', 'localhost', 'docker', 'development'].includes(key)) return 'local';
    if (['dev', 'preview', 'staging'].includes(key)) return 'dev';
    if (['prod', 'production'].includes(key)) return 'production';
    return null;
  };

  const explicit = [
    rawEnv.TRAILBASE_ENV,
    rawEnv.CODEBASE_ENV,
    rawEnv.APP_ENV,
    rawEnv.DEPLOY_ENV,
    rawEnv.VERCEL_ENV,
  ].map(normalize).find(Boolean);
  if (explicit) return explicit;

  const composeProfiles = String(rawEnv.COMPOSE_PROFILES || '')
    .split(',')
    .map((profile) => profile.trim().toLowerCase())
    .filter(Boolean);
  if (composeProfiles.includes('trailbase')) return 'local';

  const appOrigin = originFrom(rawEnv.NEXT_PUBLIC_APP_URL || rawEnv.NEXTAUTH_URL || rawEnv.API_BASE_URL);
  if (appOrigin) {
    try {
      const hostname = new URL(appOrigin).hostname.toLowerCase();
      if (LOCAL_HOST_RE.test(hostname)) return 'local';
      if (hostname === 'dev.codebase.design') return 'dev';
      if (hostname === 'codebase.design' || hostname === 'www.codebase.design') return 'production';
    } catch {
      // Ignore malformed origins and fall through to NODE_ENV.
    }
  }

  return rawEnv.NODE_ENV === 'production' ? 'production' : 'local';
}

export function resolveTrailbaseConfig(rawEnv = env) {
  const environment = normalizeTrailbaseEnvironment(rawEnv);
  const preset = TRAILBASE_ENV_PRESETS[environment] || TRAILBASE_ENV_PRESETS.local;
  const mode = rawEnv.TRAILBASE_MODE || preset.mode;
  const defaultPort = preset.controlPort || (mode === 'single' ? '4000' : '9000');
  const controlPort = rawEnv.TRAILBASE_CONTROL_PORT
    ? String(rawEnv.TRAILBASE_CONTROL_PORT)
    : defaultPort;
  const host = rawEnv.TRAILBASE_HOST || preset.host || '127.0.0.1';
  const controlBaseUrl = withoutTrailingSlash(
    rawEnv.TRAILBASE_CONTROL_BASE_URL
      || (rawEnv.TRAILBASE_HOST ? `http://${host}:${controlPort}` : null)
      || preset.controlBaseUrl
      || `http://${host}:${controlPort}`,
  );
  const internalProxyBaseUrl = withoutTrailingSlash(
    rawEnv.TRAILBASE_INTERNAL_PROXY_BASE_URL
      || (mode === 'single' ? controlBaseUrl : joinUrl(controlBaseUrl, '/proxy')),
  );

  const explicitPublicBase = rawEnv.TRAILBASE_PUBLIC_BASE_URL
    ? withoutTrailingSlash(rawEnv.TRAILBASE_PUBLIC_BASE_URL)
    : null;
  const hostPublicBase = publicBaseFromHost(rawEnv, controlPort, mode);
  const appOrigin = originFrom(rawEnv.NEXT_PUBLIC_APP_URL || rawEnv.NEXTAUTH_URL || rawEnv.API_BASE_URL);
  const appPublicBase = appOrigin && (!isLocalOrigin(appOrigin) || rawEnv.NODE_ENV === 'production')
    ? `${appOrigin}/app-api`
    : null;
  const fallbackPublicBase = mode === 'single'
    ? `http://localhost:${controlPort}`
    : `http://localhost:${controlPort}/proxy`;
  const publicBaseUrl = withoutTrailingSlash(
    explicitPublicBase || hostPublicBase || preset.publicBaseUrl || appPublicBase || fallbackPublicBase,
  );

  const appPath = (appId) => `/${encodeURIComponent(appId)}`;
  const publicAppUrl = (appId) => (
    mode === 'single' ? publicBaseUrl : joinUrl(publicBaseUrl, appPath(appId))
  );
  const internalAppUrl = (appId) => (
    mode === 'single' ? internalProxyBaseUrl : joinUrl(internalProxyBaseUrl, appPath(appId))
  );
  const healthUrl = (appId, data) => {
    if (mode === 'single') return joinUrl(controlBaseUrl, '/api/healthcheck');
    if (data?.healthUrl) return data.healthUrl;
    return joinUrl(internalAppUrl(appId), '/api/healthcheck');
  };

  return {
    environment,
    mode,
    host,
    controlPort,
    controlBaseUrl,
    internalProxyBaseUrl,
    publicBaseUrl,
    publicAppUrl,
    internalAppUrl,
    healthUrl,
  };
}

const trailbaseConfig = resolveTrailbaseConfig(env);
const CONTROL_PLANE_SECRET = env.CONTROL_PLANE_SECRET || '';
const PORT_MIN = 9100;
const PORT_MAX = 9999;

const KEY_PREFIX = 'cb:trailbase:';
const CREDS_KEY_PREFIX = 'cb:trailbase:admin:';
const CREDS_TTL_SEC = 1800;
const IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const APP_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const USED_PORTS_KEY = `${KEY_PREFIX}used_ports`;

export const TRAILBASE_ROLLING_WINDOWS = {
  daily: { label: '24h', ms: 24 * 60 * 60 * 1000 },
  weekly: { label: '7d', ms: 7 * 24 * 60 * 60 * 1000 },
  monthly: { label: '30d', ms: 30 * 24 * 60 * 60 * 1000 },
};

function appKey(appId) { return `${KEY_PREFIX}${validateTrailbaseAppId(appId)}`; }
function credsKey(appId) { return `${CREDS_KEY_PREFIX}${validateTrailbaseAppId(appId)}`; }
function controlUrl(pathname) { return joinUrl(trailbaseConfig.controlBaseUrl, pathname); }
function appProxyUrl(appId, pathname) {
  return joinUrl(trailbaseConfig.internalAppUrl(validateTrailbaseAppId(appId)), pathname);
}

function parseTimestampMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : null;
}

function isTrailbaseBackendKey(key) {
  return key.startsWith(KEY_PREFIX)
    && !key.startsWith(CREDS_KEY_PREFIX)
    && key !== USED_PORTS_KEY;
}

function backendAppIdFromKey(key) {
  return key.slice(KEY_PREFIX.length);
}

function emptyRollingWindows() {
  return Object.fromEntries(
    Object.entries(TRAILBASE_ROLLING_WINDOWS).map(([key, window]) => [
      key,
      { ...window, provisioned: 0 },
    ]),
  );
}

export function summarizeTrailbaseBackends(backends, now = Date.now()) {
  const rows = Array.isArray(backends) ? backends : [];
  const windows = emptyRollingWindows();
  const byMode = { single: 0, control: 0, other: 0 };
  const byStatus = { healthy: 0, unhealthy: 0, unknown: 0 };

  for (const backend of rows) {
    const mode = backend?.mode === 'single' || backend?.mode === 'control'
      ? backend.mode
      : 'other';
    byMode[mode] += 1;

    const status = backend?.status === 'healthy' || backend?.status === 'unhealthy'
      ? backend.status
      : 'unknown';
    byStatus[status] += 1;

    const startedAtMs = backend?.startedAtMs ?? parseTimestampMs(backend?.startedAt);
    if (startedAtMs === null) continue;
    const ageMs = Math.max(0, now - startedAtMs);
    for (const [key, window] of Object.entries(TRAILBASE_ROLLING_WINDOWS)) {
      if (ageMs <= window.ms) windows[key].provisioned += 1;
    }
  }

  return {
    total: rows.length,
    byMode,
    byStatus,
    windows,
  };
}

function assertIdentifier(value, label = 'identifier') {
  if (typeof value !== 'string' || !IDENTIFIER_RE.test(value)) {
    throw new Error(`Invalid ${label}: ${value}`);
  }
  return value;
}

export function validateTrailbaseAppId(value) {
  if (typeof value !== 'string' || !APP_ID_RE.test(value)) {
    throw new Error('Invalid TrailBase app ID');
  }
  return value;
}

export function normalizeTrailbaseControlStatus(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.apps)) {
    throw new Error('Invalid TrailBase control status');
  }

  const appIds = new Set();
  const ports = new Set();
  const apps = payload.apps.map((entry) => {
    const appId = validateTrailbaseAppId(entry?.appId);
    const port = Number(entry?.port);
    const uptime = Number(entry?.uptime);
    if (!Number.isInteger(port) || port < PORT_MIN || port > PORT_MAX) {
      throw new Error('Invalid TrailBase control port');
    }
    if (appIds.has(appId) || ports.has(port)) {
      throw new Error('Duplicate TrailBase control mapping');
    }
    appIds.add(appId);
    ports.add(port);
    return {
      appId,
      port,
      uptime: Number.isFinite(uptime) && uptime >= 0 ? uptime : 0,
    };
  });

  return { apps };
}

function normalizeOrder(order) {
  if (!order) return null;
  const raw = String(order);
  const desc = raw.startsWith('-');
  const column = desc ? raw.slice(1) : raw;
  const safeColumn = assertIdentifier(column, 'order column');
  return `${desc ? '-' : ''}${safeColumn}`;
}

/**
 * Provision a TrailBase instance for an app.
 * Returns the URL the generated app should use.
 */
export async function provisionBackend(appId) {
  appId = validateTrailbaseAppId(appId);
  const redis = getRedisClient();
  const t0 = Date.now();
  const timings = {};

  // Redis lookup — if Redis is down we skip the cache and provision fresh
  const tRedis = Date.now();
  let existing = null;
  try {
    existing = await redis.get(appKey(appId));
  } catch (err) {
    log.warn('Redis unavailable, skipping cache lookup', { appId, error: err.message });
  }
  timings.redisLookupMs = Date.now() - tRedis;

  if (existing) {
    const data = JSON.parse(existing);
    const expectedPublicUrl = trailbaseConfig.publicAppUrl(appId);
    const expectedInternalUrl = trailbaseConfig.internalAppUrl(appId);
    const configMatches = data.publicUrl === expectedPublicUrl
      && data.url === expectedInternalUrl
      && (data.mode || 'control') === trailbaseConfig.mode;
    if (!configMatches) {
      log.info('Cached backend URL no longer matches TrailBase environment config', {
        appId,
        cachedPublicUrl: data.publicUrl,
        expectedPublicUrl,
        mode: trailbaseConfig.mode,
      });
    } else {
      const tHealth = Date.now();
      try {
        const resp = await fetch(trailbaseConfig.healthUrl(appId, data), {
          signal: AbortSignal.timeout(2000),
        });
        timings.healthcheckMs = Date.now() - tHealth;
        if (resp.ok) {
          log.info('Backend cache hit', { appId, port: data.port, totalMs: Date.now() - t0, ...timings });
          return data;
        }
      } catch {
        timings.healthcheckMs = Date.now() - tHealth;
        // Grace period: if the instance was provisioned less than 15s ago,
        // it's likely still booting — return the cached data instead of
        // reprovisioning (which kills the starting instance and creates
        // an infinite reprovision loop).
        const age = data.startedAt ? Date.now() - data.startedAt : Infinity;
        if (age < 15_000) {
          log.info('Backend recently provisioned, waiting for it to start', {
            appId, port: data.port, ageMs: age, ...timings,
          });
          return data;
        }
        log.info('Stale backend, reprovisioning', { appId, ...timings });
      }
    }
  }

  if (trailbaseConfig.mode === 'single') {
    const tHealth = Date.now();
    try {
      const resp = await fetch(trailbaseConfig.healthUrl(appId), {
        signal: AbortSignal.timeout(5000),
      });
      timings.healthcheckMs = Date.now() - tHealth;
      if (!resp.ok) {
        throw new Error(`TrailBase healthcheck failed (${resp.status})`);
      }
    } catch (err) {
      timings.healthcheckMs = Date.now() - tHealth;
      log.warn('Local TrailBase sidecar is not ready', { appId, error: err.message, ...timings });
      throw new Error(`Failed to provision backend: local TrailBase sidecar is not ready (${err.message})`);
    }

    const backendData = {
      appId,
      port: Number(trailbaseConfig.controlPort),
      host: trailbaseConfig.host,
      url: trailbaseConfig.internalAppUrl(appId),
      publicUrl: trailbaseConfig.publicAppUrl(appId),
      adminPassword: null,
      mode: trailbaseConfig.mode,
      startedAt: Date.now(),
    };

    const tWrite = Date.now();
    try {
      await redis.set(appKey(appId), JSON.stringify(backendData), 'EX', 86400);
    } catch (err) {
      log.warn('Redis write failed, local backend sidecar still usable', { appId, error: err.message });
    }
    timings.redisWriteMs = Date.now() - tWrite;
    log.info('Local TrailBase sidecar selected', { appId, totalMs: Date.now() - t0, ...timings });
    return backendData;
  }

  let recovered = null;
  try {
    const controlPlaneSecret = requireControlPlaneSecret();
    const statusResp = await fetch(controlUrl('/status'), {
      headers: { 'X-Control-Secret': controlPlaneSecret },
      signal: AbortSignal.timeout(3000),
    });
    if (!statusResp.ok) {
      throw new Error(`Control status failed (${statusResp.status})`);
    }
    const status = normalizeTrailbaseControlStatus(await statusResp.json());
    const reservedPorts = status.apps.map((entry) => entry.port);
    if (reservedPorts.length > 0) {
      await redis.sadd(USED_PORTS_KEY, ...reservedPorts);
    }

    const active = status.apps.find((entry) => entry.appId === appId);
    if (active) {
      const backendData = {
        appId,
        port: active.port,
        host: trailbaseConfig.host,
        url: trailbaseConfig.internalAppUrl(appId),
        publicUrl: trailbaseConfig.publicAppUrl(appId),
        adminPassword: null,
        mode: trailbaseConfig.mode,
        startedAt: Date.now() - active.uptime,
      };
      let healthy = false;
      try {
        const healthResp = await fetch(trailbaseConfig.healthUrl(appId, backendData), {
          signal: AbortSignal.timeout(2000),
        });
        healthy = healthResp.ok;
      } catch { /* restart the known mapping below */ }
      if (healthy) {
        await redis.set(appKey(appId), JSON.stringify(backendData), 'EX', 86400);
        log.info('Recovered backend mapping from TrailBase control plane', {
          appId,
          port: active.port,
          totalMs: Date.now() - t0,
          ...timings,
        });
        return backendData;
      }
      recovered = backendData;
    }
  } catch (err) {
    log.warn('Could not reconcile TrailBase control inventory', { appId, error: err.message });
    throw new Error(`Failed to provision backend: TrailBase control inventory unavailable (${err.message})`);
  }

  const tAlloc = Date.now();
  const port = recovered?.port ?? await allocatePort(redis);
  const newlyAllocatedPort = !recovered;
  timings.allocPortMs = Date.now() - tAlloc;

  try {
    const startUrl = controlUrl('/start');
    const controlPlaneSecret = requireControlPlaneSecret();
    const tStart = Date.now();
    const resp = await fetch(startUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Control-Secret': controlPlaneSecret,
      },
      body: JSON.stringify({ appId, port }),
      signal: AbortSignal.timeout(30000),
    });
    timings.controlStartMs = Date.now() - tStart;

    if (!resp.ok) {
      const err = await resp.text();
      throw new Error(`Control API error: ${err}`);
    }

    const result = await resp.json();
    if (result.port !== undefined && Number(result.port) !== port) {
      throw new Error('Control API returned a mismatched port');
    }

    const backendData = {
      appId,
      port,
      host: trailbaseConfig.host,
      url: trailbaseConfig.internalAppUrl(appId),
      publicUrl: trailbaseConfig.publicAppUrl(appId),
      adminPassword: result.adminPassword || null,
      mode: trailbaseConfig.mode,
      startedAt: Date.now(),
    };

    const tWrite = Date.now();
    try {
      await redis.set(appKey(appId), JSON.stringify(backendData), 'EX', 86400);
    } catch (err) {
      log.warn('Redis write failed, backend provisioned but not cached', { appId, error: err.message });
    }
    timings.redisWriteMs = Date.now() - tWrite;

    // Wait for the instance to actually start before returning.
    // Without this, the next tool call arrives before the instance
    // binds its port, health-checks it, finds it dead, and
    // reprovisions — killing the one that was about to come up.
    const hUrl = trailbaseConfig.healthUrl(appId, backendData);
    for (let i = 0; i < 5; i++) {
      try {
        const hr = await fetch(hUrl, { signal: AbortSignal.timeout(2000) });
        if (hr.ok) break;
      } catch { /* still booting */ }
      await new Promise((r) => setTimeout(r, 1000));
    }

    log.info('Backend provisioned', { appId, port, totalMs: Date.now() - t0, ...timings });

    return backendData;
  } catch (err) {
    if (newlyAllocatedPort) {
      try { await redis.srem(USED_PORTS_KEY, port); } catch { /* Redis down — port leaked, acceptable */ }
    }
    log.warn('Backend provision failed', { appId, port, totalMs: Date.now() - t0, ...timings, error: err.message });
    throw new Error(`Failed to provision backend: ${err.message}`);
  }
}

/**
 * Get backend info for an app (if provisioned).
 */
export async function getBackendInfo(appId) {
  appId = validateTrailbaseAppId(appId);
  const redis = getRedisClient();
  try {
    const data = await redis.get(appKey(appId));
    return data ? JSON.parse(data) : null;
  } catch (err) {
    log.warn('Redis unavailable in getBackendInfo', { appId, error: err.message });
    return null;
  }
}

async function scanTrailbaseBackendKeys(redis) {
  const keys = [];
  let cursor = '0';
  do {
    const [nextCursor, batch] = await redis.scan(
      cursor,
      'MATCH',
      `${KEY_PREFIX}*`,
      'COUNT',
      200,
    );
    cursor = String(nextCursor);
    for (const key of batch) {
      if (isTrailbaseBackendKey(key)) keys.push(key);
    }
  } while (cursor !== '0');
  return keys;
}

async function checkTrailbaseHealth(healthUrl, healthTimeoutMs) {
  if (!healthUrl) return { status: 'unknown', statusCode: null, error: null };
  try {
    const resp = await fetch(healthUrl, {
      signal: AbortSignal.timeout(healthTimeoutMs),
    });
    return {
      status: resp.ok ? 'healthy' : 'unhealthy',
      statusCode: resp.status,
      error: null,
    };
  } catch (err) {
    return {
      status: 'unhealthy',
      statusCode: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const currentIndex = nextIndex;
        nextIndex += 1;
        results[currentIndex] = await mapper(items[currentIndex], currentIndex);
      }
    }),
  );
  return results;
}

export async function listTrailbaseBackends({
  includeHealth = false,
  now = Date.now(),
  healthTimeoutMs = 1500,
} = {}) {
  const redis = getRedisClient();
  let keys = [];
  const warnings = [];
  try {
    keys = await scanTrailbaseBackendKeys(redis);
  } catch (err) {
    log.warn('Redis unavailable while listing TrailBase backends', { error: err.message });
    warnings.push('redis_unavailable');
    const rows = [];
    return {
      generatedAt: new Date(now).toISOString(),
      rows,
      kpis: summarizeTrailbaseBackends(rows, now),
      warnings,
    };
  }

  let values = [];
  try {
    values = keys.length > 0 ? await redis.mget(...keys) : [];
  } catch (err) {
    log.warn('Redis read failed while listing TrailBase backends', { error: err.message });
    warnings.push('redis_read_failed');
    values = [];
  }

  const rows = [];
  for (let index = 0; index < keys.length; index += 1) {
    const raw = values[index];
    if (!raw) continue;
    const appId = backendAppIdFromKey(keys[index]);
    try {
      const data = JSON.parse(raw);
      const startedAtMs = parseTimestampMs(data.startedAt);
      const healthUrl = trailbaseConfig.healthUrl(appId, data);
      rows.push({
        appId: data.appId || appId,
        port: data.port ?? null,
        host: data.host ?? null,
        url: data.url ?? null,
        publicUrl: data.publicUrl ?? null,
        mode: data.mode || trailbaseConfig.mode,
        startedAt: data.startedAt ?? null,
        startedAtMs,
        startedAtIso: startedAtMs === null ? null : new Date(startedAtMs).toISOString(),
        ageMs: startedAtMs === null ? null : Math.max(0, now - startedAtMs),
        healthUrl,
        status: 'unknown',
        healthStatusCode: null,
        healthError: null,
      });
    } catch (err) {
      log.warn('Failed to parse TrailBase backend cache row', {
        appId,
        error: err.message,
      });
      warnings.push(`parse_failed:${appId}`);
    }
  }

  if (includeHealth && rows.length > 0) {
    const healthByUrl = new Map();
    await mapWithConcurrency(rows, 8, async (row) => {
      if (!healthByUrl.has(row.healthUrl)) {
        healthByUrl.set(row.healthUrl, checkTrailbaseHealth(row.healthUrl, healthTimeoutMs));
      }
      const health = await healthByUrl.get(row.healthUrl);
      row.status = health.status;
      row.healthStatusCode = health.statusCode;
      row.healthError = health.error;
      return row;
    });
  }

  rows.sort((a, b) => (b.startedAtMs ?? 0) - (a.startedAtMs ?? 0));

  return {
    generatedAt: new Date(now).toISOString(),
    rows,
    kpis: summarizeTrailbaseBackends(rows, now),
    warnings,
  };
}

/**
 * Stop a backend instance.
 */
export async function stopBackend(appId) {
  appId = validateTrailbaseAppId(appId);
  const redis = getRedisClient();
  let data;
  try {
    data = await redis.get(appKey(appId));
  } catch (err) {
    log.warn('Redis unavailable in stopBackend', { appId, error: err.message });
    return;
  }
  if (!data) return;

  const parsed = JSON.parse(data);
  const { port } = parsed;
  const mode = parsed.mode || trailbaseConfig.mode;

  if (mode === 'control') {
    const controlPlaneSecret = requireControlPlaneSecret();
    try {
      await fetch(controlUrl('/stop'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Control-Secret': controlPlaneSecret,
        },
        body: JSON.stringify({ appId }),
        signal: AbortSignal.timeout(5000),
      });
    } catch (err) {
      log.warn('Failed to stop backend', { appId, error: err.message });
    }
  }

  try {
    await redis.del(appKey(appId));
    if (mode === 'control' && port) {
      await redis.srem(USED_PORTS_KEY, port);
    }
  } catch (err) {
    log.warn('Redis cleanup failed in stopBackend', { appId, error: err.message });
  }
  log.info('Backend stopped', { appId });
}

/**
 * Allocate an unused port.
 */
async function allocatePort(redis) {
  const usedKey = USED_PORTS_KEY;

  for (let port = PORT_MIN; port <= PORT_MAX; port++) {
    const added = await redis.sadd(usedKey, port);
    if (added === 1) return port; // Successfully claimed
  }
  throw new Error('No available ports for TrailBase');
}

function getControlPlaneSecret() {
  return process.env.CONTROL_PLANE_SECRET || CONTROL_PLANE_SECRET;
}

function requireControlPlaneSecret() {
  const secret = getControlPlaneSecret();
  if (!secret) {
    throw new TrailbasePlatformError('CONTROL_PLANE_SECRET not configured on codebase backend — backend tools disabled');
  }
  return secret;
}

/**
 * Mint or reuse admin credentials for one app instance.
 *
 * The per-app TrailBase admin API requires both a bearer JWT and CSRF token.
 * The LXC control plane owns token minting so this process never shells into
 * the child instance from a tool handler.
 */
export async function getAdminCreds(appId) {
  appId = validateTrailbaseAppId(appId);
  if (trailbaseConfig.mode === 'single') {
    throw new TrailbasePlatformError('TrailBase single-sidecar mode does not expose control-plane admin credentials');
  }

  const controlPlaneSecret = requireControlPlaneSecret();
  const redis = getRedisClient();
  try {
    const cached = await redis.get(credsKey(appId));
    if (cached) {
      const parsed = JSON.parse(cached);
      if (parsed.exp && parsed.exp * 1000 - Date.now() > 5 * 60 * 1000) {
        return parsed;
      }
    }
  } catch (err) {
    log.warn('Redis unavailable for admin creds cache', { appId, error: err.message });
  }

  const resp = await fetch(controlUrl('/admin-token'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Control-Secret': controlPlaneSecret,
    },
    body: JSON.stringify({ appId }),
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    throw new TrailbasePlatformError(`admin-token failed (${resp.status}): ${body.slice(0, 200)}`, { status: resp.status });
  }

  const creds = await resp.json();
  try {
    await redis.set(credsKey(appId), JSON.stringify(creds), 'EX', CREDS_TTL_SEC);
  } catch { /* cache miss is acceptable */ }
  return creds;
}

function buildColumnSpec(columns) {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new Error('At least one data column is required');
  }

  const systemColumns = [
    {
      name: 'id',
      type_name: 'BLOB',
      data_type: 'Blob',
      affinity_type: 'Blob',
      options: [
        { Unique: { is_primary: true, conflict_clause: null } },
        'NotNull',
        { Check: 'is_uuid_v7(id)' },
        { Default: '(uuid_v7())' },
      ],
    },
    {
      name: 'created',
      type_name: 'INTEGER',
      data_type: 'Integer',
      affinity_type: 'Integer',
      options: ['NotNull', { Default: '(UNIXEPOCH())' }],
    },
  ];

  const reserved = new Set(['id', 'created']);
  const typeMap = {
    text: ['TEXT', 'Text', 'Text'],
    string: ['TEXT', 'Text', 'Text'],
    integer: ['INTEGER', 'Integer', 'Integer'],
    int: ['INTEGER', 'Integer', 'Integer'],
    number: ['REAL', 'Real', 'Real'],
    real: ['REAL', 'Real', 'Real'],
    float: ['REAL', 'Real', 'Real'],
    blob: ['BLOB', 'Blob', 'Blob'],
    boolean: ['INTEGER', 'Integer', 'Integer'],
    bool: ['INTEGER', 'Integer', 'Integer'],
  };

  const dataColumns = columns.map((column) => {
    const columnName = assertIdentifier(column.name, 'column name');
    if (reserved.has(column.name)) {
      throw new Error(`Column name "${column.name}" is reserved and added automatically`);
    }

    const mapped = typeMap[String(column.type || '').toLowerCase()];
    if (!mapped) {
      throw new Error(`Unsupported column type "${column.type}" for "${column.name}" (use text|integer|real|blob)`);
    }

    return {
      name: columnName,
      type_name: mapped[0],
      data_type: mapped[1],
      affinity_type: mapped[2],
      options: column.required ? ['NotNull'] : [],
    };
  });

  return [...systemColumns, ...dataColumns];
}

/**
 * Create a STRICT TrailBase table and expose it through the records API.
 */
export async function createTable({ appId, name, columns, read, write }) {
  const tableName = assertIdentifier(name, 'table name');
  const fullColumns = buildColumnSpec(columns);
  if (read !== 'public' && read !== 'auth') throw new Error('read must be public or auth');
  if (write !== 'public' && write !== 'auth') throw new Error('write must be public or auth');

  const controlPlaneSecret = requireControlPlaneSecret();
  const creds = await getAdminCreds(appId);
  const createResp = await fetch(appProxyUrl(appId, '/api/_admin/table'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${creds.token}`,
      'CSRF-Token': creds.csrfToken,
    },
    body: JSON.stringify({
      schema: {
        name: { name: tableName, database_schema: null },
        strict: true,
        columns: fullColumns,
        foreign_keys: [],
        unique: [],
        checks: [],
        virtual_table: false,
        temporary: false,
      },
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!createResp.ok) {
    const body = await createResp.text().catch(() => '');
    const message = `create table failed (${createResp.status}): ${body.slice(0, 240)}`;
    if (isPlatformHttpStatus(createResp.status)) {
      throw new TrailbasePlatformError(message, { status: createResp.status });
    }
    throw new Error(message);
  }

  const createResult = await createResp.json();
  const registerResp = await fetch(controlUrl('/register-record-api'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Control-Secret': controlPlaneSecret,
    },
    body: JSON.stringify({ appId, name: tableName, tableName, read, write }),
    signal: AbortSignal.timeout(15000),
  });
  if (!registerResp.ok) {
    const body = await registerResp.text().catch(() => '');
    const message = `register record API failed (${registerResp.status}): ${body.slice(0, 240)}`;
    if (isPlatformHttpStatus(registerResp.status)) {
      throw new TrailbasePlatformError(message, { status: registerResp.status });
    }
    throw new Error(message);
  }

  try { await getRedisClient().del(credsKey(appId)); } catch { /* child restarted; stale cache is non-fatal */ }

  return {
    table: tableName,
    sql: createResult.sql,
    columns: fullColumns.map((column) => ({ name: column.name, type: column.type_name })),
    recordApiBase: `/api/records/v1/${tableName}`,
  };
}

export async function seedRows({ appId, table, rows }) {
  const tableName = assertIdentifier(table, 'table name');
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('rows must be a non-empty array');
  }
  if (rows.length > 100) {
    throw new Error('seed limit is 100 rows per call');
  }

  const inserted = [];
  const errors = [];
  for (let index = 0; index < rows.length; index++) {
    try {
      const resp = await fetch(appProxyUrl(appId, `/api/records/v1/${tableName}`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rows[index]),
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) {
        const body = await resp.text().catch(() => '');
        errors.push({ index, error: `${resp.status}: ${body.slice(0, 160)}` });
        continue;
      }
      const data = await resp.json();
      inserted.push(...(data.ids || []));
    } catch (err) {
      errors.push({ index, error: err.message });
    }
  }

  return { table: tableName, inserted: inserted.length, ids: inserted, errors };
}

export async function queryRows({ appId, table, filter, limit, order }) {
  const tableName = assertIdentifier(table, 'table name');
  const params = new URLSearchParams();
  if (filter && typeof filter === 'object' && !Array.isArray(filter)) {
    for (const [key, value] of Object.entries(filter)) {
      if (value == null) continue;
      const safeKey = assertIdentifier(key, 'filter column');
      params.append(`filter[${safeKey}]`, String(value));
    }
  }
  if (limit != null) params.set('limit', String(Math.max(1, Math.min(200, Number(limit) || 50))));
  const safeOrder = normalizeOrder(order);
  if (safeOrder) params.set('order', safeOrder);

  const query = params.toString();
  const resp = await fetch(appProxyUrl(appId, `/api/records/v1/${tableName}${query ? `?${query}` : ''}`), {
    method: 'GET',
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    const body = await resp.text().catch(() => '');
    const message = `query failed (${resp.status}): ${body.slice(0, 240)}`;
    if (resp.status >= 500) throw new TrailbasePlatformError(message, { status: resp.status });
    throw new Error(message);
  }

  const data = await resp.json();
  const records = Array.isArray(data.records) ? data.records : [];
  return { table: tableName, count: records.length, rows: records, cursor: data.cursor || null };
}

/**
 * Check if the generated plan indicates backend requirements.
 * Parses the "# Backend Requirements" section from the plan markdown.
 * Browser-only storage is frontend persistence, not a server backend.
 */
export function planNeedsBackend(planMarkdown) {
  if (!planMarkdown) return false;

  const match = planMarkdown.match(/#+\s*Backend Requirements\s*\n([\s\S]*?)(?=\n#+\s|\n*$)/i);
  if (!match) return false;

  const section = match[1].trim().toLowerCase();
  if (!section) return false;

  if (/^(?:[-*]\s*)?none\b/.test(section) || /frontend.only/.test(section)) return false;

  const browserStorage = /\b(?:localstorage|sessionstorage|indexeddb|browser storage)\b/.test(section);
  const serverRequirement = /\b(?:user authentication|sign.?up|login|trailbase|database|server-side persistence|shared data|multi-user|crud collections?|file uploads?|api endpoints?)\b/.test(section);
  if (browserStorage && !serverRequirement) return false;

  return true;
}

export function isBackendProvisioningAvailable() {
  return Boolean(getControlPlaneSecret());
}

/**
 * Cheap liveness probe of the route backend_create_table depends on.
 *
 * Control mode: the control plane must answer /status, and — when any app
 * instance is running — an unauthenticated GET of that instance's admin table
 * route must reach TrailBase (401/403/405 prove the route exists; 404 or 5xx
 * mean table creation cannot work). Single-sidecar mode only checks health.
 * Never throws; callers cache the verdict (see backendCapability.js).
 *
 * @returns {Promise<{ usable: boolean, reason: string }>}
 */
export async function probeTrailbaseAdminRoute() {
  const secret = getControlPlaneSecret();
  if (!secret) return { usable: false, unconfigured: true, reason: 'CONTROL_PLANE_SECRET not configured' };
  try {
    if (trailbaseConfig.mode === 'single') {
      const resp = await fetch(joinUrl(trailbaseConfig.controlBaseUrl, '/api/healthcheck'), {
        signal: AbortSignal.timeout(3000),
      });
      return resp.ok
        ? { usable: true, reason: 'single-sidecar healthcheck ok' }
        : { usable: false, reason: `TrailBase healthcheck failed (${resp.status})` };
    }
    const statusResp = await fetch(controlUrl('/status'), {
      headers: { 'X-Control-Secret': secret },
      signal: AbortSignal.timeout(3000),
    });
    if (!statusResp.ok) {
      return { usable: false, reason: `TrailBase control status failed (${statusResp.status})` };
    }
    const status = normalizeTrailbaseControlStatus(await statusResp.json());
    const sample = status.apps[0];
    if (!sample) return { usable: true, reason: 'control plane up; no running app to probe' };
    const adminResp = await fetch(appProxyUrl(sample.appId, '/api/_admin/table'), {
      method: 'GET',
      signal: AbortSignal.timeout(3000),
    });
    if (adminResp.status === 404 || adminResp.status >= 500) {
      return { usable: false, reason: `TrailBase admin table route answered ${adminResp.status}` };
    }
    return { usable: true, reason: `admin table route reachable (${adminResp.status})` };
  } catch (err) {
    return { usable: false, reason: `TrailBase unreachable: ${err.message}` };
  }
}

/**
 * Keyword-based fallback for when no plan is available (Glue offline, headless API, etc.).
 */
export function detectBackendNeeds(prompt) {
  const lower = prompt.toLowerCase();
  return !!lower.match(/\b(login|sign.?up|signup|auth|account|save|database|persist|store|user.?data|profile|dashboard|crud|admin.?panel|real.?time|chat|comments|likes|votes|bookmark|favorites|shopping.?cart|checkout|orders|todo|task|note|blog|post|message|notification|feed|follow|friend|team|workspace|kanban|board|inventory|booking|reservation|appointment|calendar|schedule|form.?submission|survey|poll|quiz|leaderboard|score|payment|subscription|invoice)\b/);
}
