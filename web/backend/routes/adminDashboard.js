/**
 * Admin Dashboard Routes (Q-30)
 *
 * Internal endpoints exposing aggregated build telemetry.
 * Gated by the `X-Admin-Token` header matching `ADMIN_DASHBOARD_TOKEN`.
 * No full auth/session integration — v1 is operator-only via env var.
 */
import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { convexQuery } from '../lib/convexClient.js';
import {
  TRAILBASE_ROLLING_WINDOWS,
  listTrailbaseBackends,
  stopBackend,
} from '../lib/trailbaseOrchestrator.js';
import { projectService } from '../services/projectService.js';

const router = Router();

// Lazy-load generated Convex internal API.
//
// The import specifier is a string literal so vitest's `vi.mock` for
// `../../convex/_generated/api.js` intercepts the resolution. The
// previous `String('...')` wrapper hid the specifier from tsc back
// when the generated dir was checked out empty — it's committed now,
// and the wrapper was silently breaking every test that mocked the
// generated module.
let _internal = null;
async function getInternal() {
  if (!_internal) {
    try { _internal = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; }
    catch { /* not generated yet */ }
  }
  return _internal;
}

function getCookieValue(req, name) {
  const header = req.headers?.cookie;
  if (!header) return undefined;
  const match = header.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : undefined;
}

export function checkAdminToken(req) {
  const provided = req.get('X-Admin-Token') || getCookieValue(req, 'codebase-admin-gate');
  if (!provided) return false;
  const candidates = [
    process.env.ADMIN_DASHBOARD_TOKEN,
    process.env.ADMIN_PASSKEY,
  ].filter(Boolean);
  const providedBuf = Buffer.from(provided);
  for (const expected of candidates) {
    const expectedBuf = Buffer.from(expected);
    if (providedBuf.length !== expectedBuf.length) continue;
    if (timingSafeEqual(providedBuf, expectedBuf)) return true;
  }
  return false;
}

const DEFAULT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_WINDOW_MS = 90 * 24 * 60 * 60 * 1000;
const MIN_WINDOW_MS = 60 * 60 * 1000; // one hour
const MAX_FILTER_LEN = 128;
const TRAILBASE_DEFAULT_LIMIT = 100;
const TRAILBASE_MAX_LIMIT = 500;
const TRAILBASE_MODE_VALUES = new Set(['all', 'single', 'control', 'none', 'other']);
const TRAILBASE_STATUS_VALUES = new Set([
  'all',
  'healthy',
  'unhealthy',
  'unknown',
  'not_provisioned',
]);

// ─── Response cache ────────────────────────────────────────────────
// A 30-second TTL covers the common case of "operator opens the page
// and toggles windows rapidly". Keyed by the full query string plus
// the admin token so a leaked/rotated token can't pull cached data.
// Bounded size so a misbehaving client can't blow out memory with
// unique query strings.
const CACHE_TTL_MS = 30_000;
const CACHE_MAX_ENTRIES = 256;
export const _cache = new Map();

export function _cacheKey(token, path, query) {
  const params = Object.keys(query)
    .sort()
    .map((k) => `${k}=${query[k]}`)
    .join('&');
  return `${token}|${path}|${params}`;
}

export function _cacheGet(key, now = Date.now()) {
  const entry = _cache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    _cache.delete(key);
    return null;
  }
  // LRU-ish: re-insert to move to tail.
  _cache.delete(key);
  _cache.set(key, entry);
  return entry.value;
}

export function _cacheSet(key, value, now = Date.now()) {
  if (_cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = _cache.keys().next().value;
    if (oldest !== undefined) _cache.delete(oldest);
  }
  _cache.set(key, { value, expiresAt: now + CACHE_TTL_MS });
}

export function _cacheClear() {
  _cache.clear();
}

// ─── Rate limit ────────────────────────────────────────────────────
// Sliding-window counter per token. 60 requests/minute is plenty for
// a human operator driving the UI, and hard-caps the damage from a
// stuck auto-refresh tab or scripted caller.
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 60;
export const _rateLimit = new Map();

export function _rateLimitCheck(token, now = Date.now()) {
  const hits = _rateLimit.get(token) ?? [];
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = hits.filter((t) => t > cutoff);
  if (recent.length >= RATE_LIMIT_MAX) {
    _rateLimit.set(token, recent);
    const retryAfterMs = recent[0] + RATE_LIMIT_WINDOW_MS - now;
    return { ok: false, retryAfterMs };
  }
  recent.push(now);
  _rateLimit.set(token, recent);
  return { ok: true };
}

export function _rateLimitClear() {
  _rateLimit.clear();
}

function parseBoolean(raw) {
  const s = String(raw).toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes') return true;
  if (s === '0' || s === 'false' || s === 'no') return false;
  return null;
}

export function parseBuildSuccessQuery(query) {
  const out = {};
  if (query.windowMs !== undefined && query.windowMs !== '') {
    const n = Number(query.windowMs);
    if (!Number.isFinite(n) || n < MIN_WINDOW_MS || n > MAX_WINDOW_MS) {
      return { error: `windowMs must be between ${MIN_WINDOW_MS} and ${MAX_WINDOW_MS}` };
    }
    out.windowMs = n;
  }
  for (const key of ['model', 'template']) {
    const raw = query[key];
    if (raw === undefined || raw === '') continue;
    if (typeof raw !== 'string' || raw.length > MAX_FILTER_LEN) {
      return { error: `${key} must be a string shorter than ${MAX_FILTER_LEN} chars` };
    }
    out[key] = raw;
  }
  for (const key of ['compare', 'excludeQa', 'qaOnly']) {
    const raw = query[key];
    if (raw === undefined || raw === '') continue;
    const parsed = parseBoolean(raw);
    if (parsed === null) return { error: `${key} must be a boolean` };
    out[key] = parsed;
  }
  if (out.excludeQa && out.qaOnly) {
    return { error: 'excludeQa and qaOnly are mutually exclusive' };
  }
  return { value: out };
}

export function parseRecentFailuresQuery(query) {
  const out = {};
  if (query.windowMs !== undefined && query.windowMs !== '') {
    const n = Number(query.windowMs);
    if (!Number.isFinite(n) || n < MIN_WINDOW_MS || n > MAX_WINDOW_MS) {
      return { error: `windowMs must be between ${MIN_WINDOW_MS} and ${MAX_WINDOW_MS}` };
    }
    out.windowMs = n;
  }
  for (const key of ['model', 'template']) {
    const raw = query[key];
    if (raw === undefined || raw === '') continue;
    if (typeof raw !== 'string' || raw.length > MAX_FILTER_LEN) {
      return { error: `${key} must be a string shorter than ${MAX_FILTER_LEN} chars` };
    }
    out[key] = raw;
  }
  if (query.limit !== undefined && query.limit !== '') {
    const n = Number(query.limit);
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      return { error: 'limit must be between 1 and 100' };
    }
    out.limit = Math.floor(n);
  }
  for (const key of ['excludeQa', 'qaOnly']) {
    const raw = query[key];
    if (raw === undefined || raw === '') continue;
    const parsed = parseBoolean(raw);
    if (parsed === null) return { error: `${key} must be a boolean` };
    out[key] = parsed;
  }
  if (out.excludeQa && out.qaOnly) {
    return { error: 'excludeQa and qaOnly are mutually exclusive' };
  }
  return { value: out };
}

export function parseTrailbaseProjectsQuery(query) {
  const out = {
    includeHealth: true,
    limit: TRAILBASE_DEFAULT_LIMIT,
    mode: 'all',
    status: 'all',
    q: null,
    userId: null,
  };

  if (query.includeHealth !== undefined && query.includeHealth !== '') {
    const parsed = parseBoolean(query.includeHealth);
    if (parsed === null) return { error: 'includeHealth must be a boolean' };
    out.includeHealth = parsed;
  }

  if (query.userId !== undefined && query.userId !== '') {
    if (typeof query.userId !== 'string' || query.userId.length > MAX_FILTER_LEN) {
      return { error: `userId must be a string shorter than ${MAX_FILTER_LEN} chars` };
    }
    out.userId = query.userId.trim() || null;
  }

  if (query.limit !== undefined && query.limit !== '') {
    const n = Number(query.limit);
    if (!Number.isFinite(n) || n < 1 || n > TRAILBASE_MAX_LIMIT) {
      return { error: `limit must be between 1 and ${TRAILBASE_MAX_LIMIT}` };
    }
    out.limit = Math.floor(n);
  }

  if (query.mode !== undefined && query.mode !== '') {
    if (typeof query.mode !== 'string') return { error: 'mode must be a string' };
    const mode = query.mode.toLowerCase();
    if (!TRAILBASE_MODE_VALUES.has(mode)) {
      return { error: 'mode must be one of all, single, control, none, other' };
    }
    out.mode = mode;
  }

  if (query.status !== undefined && query.status !== '') {
    if (typeof query.status !== 'string') return { error: 'status must be a string' };
    const status = query.status.toLowerCase();
    if (!TRAILBASE_STATUS_VALUES.has(status)) {
      return {
        error: 'status must be one of all, healthy, unhealthy, unknown, not_provisioned',
      };
    }
    out.status = status;
  }

  if (query.q !== undefined && query.q !== '') {
    if (typeof query.q !== 'string' || query.q.length > MAX_FILTER_LEN) {
      return { error: `q must be a string shorter than ${MAX_FILTER_LEN} chars` };
    }
    out.q = query.q.trim() || null;
  }

  return { value: out };
}

function projectSummary(project) {
  if (!project) return null;
  return {
    id: project.id ?? null,
    uuid: project.uuid ?? null,
    name: project.displayName || project.name || project.fullName || project.id || 'Untitled project',
    fullName: project.fullName ?? null,
    userId: project.userId ?? null,
    sessionId: project.sessionId ?? null,
    createdAt: project.createdAt ?? null,
    completedAt: project.completedAt ?? null,
    status: project.status || project.metadata?.status || null,
    type: project.type || project.projectType || project.metadata?.type || null,
    scaffoldId: project.scaffoldId || project.metadata?.scaffoldId || null,
    path: project.path ?? null,
  };
}

function projectAliases(project) {
  const aliases = [
    project?.id,
    project?.uuid,
    project?.sessionId,
  ].filter(Boolean);
  return Array.from(new Set(aliases.map(String)));
}

function backendForProject(project, backendsByAppId) {
  for (const alias of projectAliases(project)) {
    const backend = backendsByAppId.get(alias);
    if (backend) return backend;
  }
  return null;
}

function createTrailbaseAdminRow({ project = null, backend = null }) {
  const summary = projectSummary(project);
  const provisioned = Boolean(backend);
  return {
    appId: backend?.appId ?? summary?.id ?? summary?.uuid ?? summary?.sessionId ?? null,
    projectId: summary?.id ?? backend?.appId ?? null,
    trailbaseProvisioned: provisioned,
    mode: provisioned ? (backend.mode || 'other') : 'none',
    status: provisioned ? (backend.status || 'unknown') : 'not_provisioned',
    port: backend?.port ?? null,
    host: backend?.host ?? null,
    url: backend?.url ?? null,
    publicUrl: backend?.publicUrl ?? null,
    healthUrl: backend?.healthUrl ?? null,
    healthStatusCode: backend?.healthStatusCode ?? null,
    healthError: backend?.healthError ?? null,
    startedAt: backend?.startedAt ?? null,
    startedAtMs: backend?.startedAtMs ?? null,
    startedAtIso: backend?.startedAtIso ?? null,
    ageMs: backend?.ageMs ?? null,
    project: summary,
  };
}

function rowSortTime(row) {
  if (row.startedAtMs) return row.startedAtMs;
  const createdAt = row.project?.createdAt ? Date.parse(row.project.createdAt) : NaN;
  return Number.isFinite(createdAt) ? createdAt : 0;
}

function searchText(row) {
  return [
    row.appId,
    row.projectId,
    row.mode,
    row.status,
    row.publicUrl,
    row.url,
    row.host,
    row.project?.id,
    row.project?.uuid,
    row.project?.name,
    row.project?.fullName,
    row.project?.userId,
    row.project?.sessionId,
    row.project?.status,
    row.project?.type,
    row.project?.scaffoldId,
  ].filter(Boolean).join(' ').toLowerCase();
}

function rowMatchesFilters(row, filters) {
  if (filters.mode !== 'all' && row.mode !== filters.mode) return false;
  if (filters.status !== 'all' && row.status !== filters.status) return false;
  if (filters.q && !searchText(row).includes(filters.q.toLowerCase())) return false;
  if (filters.userId && row.project?.userId !== filters.userId) return false;
  return true;
}

function emptyTrailbaseAdminWindows() {
  return Object.fromEntries(
    Object.entries(TRAILBASE_ROLLING_WINDOWS).map(([key, window]) => [
      key,
      { ...window, provisioned: 0 },
    ]),
  );
}

// Resource-warning thresholds. Long-running healthy backends ("stale")
// usually indicate a forgotten preview; long-running unhealthy ones are
// actively wasting resources. Operators see both as banners on /admin/trailbase.
const TRAILBASE_STALE_AGE_MS = 24 * 60 * 60 * 1000;
const TRAILBASE_UNHEALTHY_AGE_MS = 60 * 60 * 1000;

function trailbaseAdminKpis(rows, now = Date.now()) {
  const windows = emptyTrailbaseAdminWindows();
  const totals = {
    projects: 0,
    provisioned: 0,
    notProvisioned: 0,
    orphanBackends: 0,
    healthy: 0,
    unhealthy: 0,
    unknown: 0,
    single: 0,
    control: 0,
    otherMode: 0,
    stale: 0,
    unhealthyOld: 0,
  };

  for (const row of rows) {
    if (row.project) totals.projects += 1;
    else totals.orphanBackends += 1;

    if (!row.trailbaseProvisioned) {
      totals.notProvisioned += 1;
      continue;
    }

    totals.provisioned += 1;
    if (row.status === 'healthy') totals.healthy += 1;
    else if (row.status === 'unhealthy') totals.unhealthy += 1;
    else totals.unknown += 1;

    if (row.mode === 'single') totals.single += 1;
    else if (row.mode === 'control') totals.control += 1;
    else totals.otherMode += 1;

    if (!row.startedAtMs) continue;
    const ageMs = Math.max(0, now - row.startedAtMs);
    for (const [key, window] of Object.entries(TRAILBASE_ROLLING_WINDOWS)) {
      if (ageMs <= window.ms) windows[key].provisioned += 1;
    }
    if (row.status === 'healthy' && ageMs > TRAILBASE_STALE_AGE_MS) totals.stale += 1;
    if (row.status === 'unhealthy' && ageMs > TRAILBASE_UNHEALTHY_AGE_MS) totals.unhealthyOld += 1;
  }

  return { totals, windows };
}

// 30-day daily provisioning curve. Buckets project createdAt into UTC days
// so the dashboard can render a small spark/bar chart without storing a
// time-series table.
const TRAILBASE_TREND_DAYS = 30;

export function trailbaseProvisioningTrend(rows, now = Date.now()) {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const earliest = todayStart - (TRAILBASE_TREND_DAYS - 1) * DAY_MS;
  const buckets = Array.from({ length: TRAILBASE_TREND_DAYS }, (_, i) => ({
    dayStart: earliest + i * DAY_MS,
    date: new Date(earliest + i * DAY_MS).toISOString().slice(0, 10),
    provisioned: 0,
  }));
  for (const row of rows) {
    if (!row.trailbaseProvisioned) continue;
    const createdRaw = row.project?.createdAt
      ? Date.parse(row.project.createdAt)
      : row.startedAtMs;
    if (!Number.isFinite(createdRaw)) continue;
    const idx = Math.floor((createdRaw - earliest) / DAY_MS);
    if (idx < 0 || idx >= TRAILBASE_TREND_DAYS) continue;
    buckets[idx].provisioned += 1;
  }
  return buckets;
}

// Shared pre-handler: auth + rate limit. Returns the token string on
// success, or sends a response and returns null on failure.
function guard(req, res) {
  if (!checkAdminToken(req)) {
    res.status(401).json({ error: 'unauthorized' });
    return null;
  }
  const token = req.get('X-Admin-Token') || getCookieValue(req, 'codebase-admin-gate');
  const rl = _rateLimitCheck(token);
  if (!rl.ok) {
    res.set('Retry-After', String(Math.ceil(rl.retryAfterMs / 1000)));
    res.status(429).json({ error: 'rate_limited', retryAfterMs: rl.retryAfterMs });
    return null;
  }
  return token;
}

router.get('/admin/dashboard/build-success', async (req, res) => {
  const token = guard(req, res);
  if (!token) return;
  const parsed = parseBuildSuccessQuery(req.query);
  if (parsed.error) {
    return res.status(400).json({ error: 'invalid_query', message: parsed.error });
  }
  const { windowMs, model, template, compare, excludeQa, qaOnly } = parsed.value;
  const cacheKey = _cacheKey(token, '/build-success', req.query);
  const hit = _cacheGet(cacheKey);
  if (hit) {
    res.set('X-Cache', 'HIT');
    return res.json(hit);
  }
  try {
    const internal = await getInternal();
    if (!internal) {
      return res.status(503).json({ error: 'convex_unavailable' });
    }
    const queryArgs = {};
    if (windowMs !== undefined) queryArgs.windowMs = windowMs;
    if (model) queryArgs.model = model;
    if (template) queryArgs.template = template;
    if (compare) queryArgs.compare = true;
    if (excludeQa) queryArgs.excludeQa = true;
    if (qaOnly) queryArgs.qaOnly = true;
    const result = await convexQuery(internal.usageLog.successRate, queryArgs);
    const payload = {
      windowMs: windowMs ?? DEFAULT_WINDOW_MS,
      generatedAt: new Date().toISOString(),
      filter: {
        model: model ?? null,
        template: template ?? null,
        excludeQa: excludeQa ?? false,
        qaOnly: qaOnly ?? false,
      },
      ...(result || {
        byModel: [],
        byTemplate: [],
        byOutcome: [],
        daily: [],
        offenders: [],
        totals: null,
        previous: null,
      }),
    };
    _cacheSet(cacheKey, payload);
    res.set('X-Cache', 'MISS');
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'aggregation_failed', message: err.message });
  }
});

router.get('/admin/dashboard/recent-failures', async (req, res) => {
  const token = guard(req, res);
  if (!token) return;
  const parsed = parseRecentFailuresQuery(req.query);
  if (parsed.error) {
    return res.status(400).json({ error: 'invalid_query', message: parsed.error });
  }
  const { windowMs, model, template, limit, excludeQa, qaOnly } = parsed.value;
  const cacheKey = _cacheKey(token, '/recent-failures', req.query);
  const hit = _cacheGet(cacheKey);
  if (hit) {
    res.set('X-Cache', 'HIT');
    return res.json(hit);
  }
  try {
    const internal = await getInternal();
    if (!internal) {
      return res.status(503).json({ error: 'convex_unavailable' });
    }
    const queryArgs = {};
    if (windowMs !== undefined) queryArgs.windowMs = windowMs;
    if (model) queryArgs.model = model;
    if (template) queryArgs.template = template;
    if (limit !== undefined) queryArgs.limit = limit;
    if (excludeQa) queryArgs.excludeQa = true;
    if (qaOnly) queryArgs.qaOnly = true;
    const rows = (await convexQuery(internal.usageLog.recentFailures, queryArgs)) || [];
    const payload = {
      generatedAt: new Date().toISOString(),
      filter: {
        model: model ?? null,
        template: template ?? null,
        excludeQa: excludeQa ?? false,
        qaOnly: qaOnly ?? false,
      },
      rows,
    };
    _cacheSet(cacheKey, payload);
    res.set('X-Cache', 'MISS');
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'recent_failures_failed', message: err.message });
  }
});

// Operator-driven stop. Wraps the orchestrator's stopBackend so the same
// guard + rate-limit applies. Idempotent — stopping a non-existent backend
// is a no-op (the orchestrator handles that).
router.post('/admin/dashboard/trailbase/projects/:appId/stop', async (req, res) => {
  const token = guard(req, res);
  if (!token) return;
  const appId = String(req.params.appId || '').trim();
  if (!appId) return res.status(400).json({ error: 'appId_required' });
  if (appId.length > MAX_FILTER_LEN) {
    return res.status(400).json({ error: 'appId_too_long' });
  }
  try {
    await stopBackend(appId);
    // Bust any cached inventory pages so the operator sees the new state.
    _cacheClear();
    res.json({ ok: true, appId, stoppedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: 'stop_failed', message: err.message });
  }
});

router.get('/admin/dashboard/trailbase/projects', async (req, res) => {
  const token = guard(req, res);
  if (!token) return;
  const parsed = parseTrailbaseProjectsQuery(req.query);
  if (parsed.error) {
    return res.status(400).json({ error: 'invalid_query', message: parsed.error });
  }
  const filters = parsed.value;
  const cacheKey = _cacheKey(token, '/trailbase/projects', req.query);
  const hit = _cacheGet(cacheKey);
  if (hit) {
    res.set('X-Cache', 'HIT');
    return res.json(hit);
  }

  try {
    const now = Date.now();
    const [inventory, projects] = await Promise.all([
      listTrailbaseBackends({ includeHealth: filters.includeHealth, now }),
      projectService.listProjects(),
    ]);

    const backendsByAppId = new Map();
    for (const backend of inventory.rows || []) {
      if (backend?.appId) backendsByAppId.set(String(backend.appId), backend);
    }

    const usedBackendIds = new Set();
    const allRows = [];
    for (const project of projects || []) {
      const backend = backendForProject(project, backendsByAppId);
      if (backend?.appId) usedBackendIds.add(String(backend.appId));
      allRows.push(createTrailbaseAdminRow({ project, backend }));
    }

    for (const backend of inventory.rows || []) {
      if (!backend?.appId || usedBackendIds.has(String(backend.appId))) continue;
      allRows.push(createTrailbaseAdminRow({ backend }));
    }

    allRows.sort((a, b) => rowSortTime(b) - rowSortTime(a));

    const filteredRows = allRows.filter((row) => rowMatchesFilters(row, filters));
    const { totals, windows } = trailbaseAdminKpis(filteredRows, now);
    const returnedRows = filteredRows.slice(0, filters.limit);
    const trend = trailbaseProvisioningTrend(filteredRows, now);
    const payload = {
      generatedAt: inventory.generatedAt || new Date(now).toISOString(),
      filter: filters,
      windows,
      trend,
      totals: {
        ...totals,
        totalRows: filteredRows.length,
        returnedRows: returnedRows.length,
        allProjects: (projects || []).length,
        allTrailbaseBackends: inventory.kpis?.total ?? (inventory.rows || []).length,
      },
      rows: returnedRows,
      warnings: inventory.warnings || [],
    };
    _cacheSet(cacheKey, payload);
    res.set('X-Cache', 'MISS');
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: 'trailbase_inventory_failed', message: err.message });
  }
});

// ─── Provider Health ──────────────────────────────────────────────
router.get('/admin/dashboard/provider-health', async (req, res) => {
  if (!checkAdminToken(req)) return res.status(401).json({ error: 'unauthorized' });
  try {
    const { getProviderStatuses } = await import('../services/providerHealthMonitor.js');
    const statuses = getProviderStatuses();
    const allOk = statuses.every((s) => s.status === 'ok');
    res.json({
      status: allOk ? 'ok' : statuses.some((s) => s.status === 'down') ? 'degraded' : 'warning',
      providers: statuses,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: 'provider_health_failed', message: err.message });
  }
});

router.get('/admin/dashboard/inference-health', async (req, res) => {
  if (!checkAdminToken(req)) return res.status(401).json({ error: 'unauthorized' });
  try {
    const { getInferenceHealth } = await import('../services/inferenceMetricsService.js');
    res.json(await getInferenceHealth());
  } catch {
    res.status(503).json({ error: 'inference_metrics_unavailable' });
  }
});

export default router;
