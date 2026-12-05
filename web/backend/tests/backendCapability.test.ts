/**
 * The app backend (TrailBase) must never be able to fail a build. Production
 * 2026-09-27: the admin table route answered 404, every backend_create_table
 * failed, and the governor stopped the build as a tool-error spiral. These
 * tests pin the cached capability check and the platform-vs-model error split.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const alerts = vi.hoisted(() => ({
  sendOpsAlert: vi.fn(async (_alert: any) => ({ sent: true })),
  resolveOpsAlert: vi.fn(async () => ({ sent: true })),
}));
vi.mock('../services/discordAlerts.js', () => alerts);

import {
  BACKEND_CAPABILITY_TTL_MS,
  TrailbasePlatformError,
  _resetBackendCapabilityForTests,
  ensureBackendCapability,
  isBackendKnownUnavailable,
  isBackendPlatformFailure,
  markBackendUnavailable,
} from '../lib/backendCapability.js';
import { getBackendToolDefinitions } from '../agent/toolDefinitions.js';

const flagBefore = process.env.FEATURE_AI_BACKEND_TOOLS;
const secretBefore = process.env.CONTROL_PLANE_SECRET;

beforeEach(() => {
  _resetBackendCapabilityForTests();
  alerts.sendOpsAlert.mockClear();
  alerts.resolveOpsAlert.mockClear();
  process.env.FEATURE_AI_BACKEND_TOOLS = '1';
  process.env.CONTROL_PLANE_SECRET = 'secret';
});

afterEach(() => {
  _resetBackendCapabilityForTests();
  if (flagBefore === undefined) delete process.env.FEATURE_AI_BACKEND_TOOLS;
  else process.env.FEATURE_AI_BACKEND_TOOLS = flagBefore;
  if (secretBefore === undefined) delete process.env.CONTROL_PLANE_SECRET;
  else process.env.CONTROL_PLANE_SECRET = secretBefore;
});

describe('isBackendPlatformFailure', () => {
  it('treats platform HTTP, connection, timeout and provisioning failures as platform', () => {
    expect(isBackendPlatformFailure(new TrailbasePlatformError('create table failed (404): ', { status: 404 }))).toBe(true);
    expect(isBackendPlatformFailure(new TypeError('fetch failed'))).toBe(true);
    expect(isBackendPlatformFailure(Object.assign(new Error('boom'), { cause: { code: 'ECONNREFUSED' } }))).toBe(true);
    expect(isBackendPlatformFailure(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }))).toBe(true);
    expect(isBackendPlatformFailure(new Error('Failed to provision backend: Control API error'))).toBe(true);
  });

  it('leaves model-argument errors as ordinary errors', () => {
    expect(isBackendPlatformFailure(new Error('Unsupported column type "date" for "made" (use text|integer|real|blob)'))).toBe(false);
    expect(isBackendPlatformFailure(new Error('Column name "id" is reserved and added automatically'))).toBe(false);
    expect(isBackendPlatformFailure(new Error('Invalid table name: 1recipes'))).toBe(false);
    expect(isBackendPlatformFailure(new Error('create table failed (400): duplicate column'))).toBe(false);
  });
});

describe('ensureBackendCapability', () => {
  it('probes once per TTL and reuses the cached verdict', async () => {
    let now = 1_000;
    const probe = vi.fn(async () => ({ usable: true, reason: 'ok' }));

    expect(await ensureBackendCapability({ probe, now: () => now })).toBe(true);
    now += BACKEND_CAPABILITY_TTL_MS - 1;
    expect(await ensureBackendCapability({ probe, now: () => now })).toBe(true);
    expect(probe).toHaveBeenCalledTimes(1);

    now += 2;
    await ensureBackendCapability({ probe, now: () => now });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it('shares one in-flight probe between concurrent callers', async () => {
    const probe = vi.fn(async () => ({ usable: true, reason: 'ok' }));
    await Promise.all([ensureBackendCapability({ probe }), ensureBackendCapability({ probe })]);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('hides backend tools and alerts once when the admin route is unusable', async () => {
    const probe = vi.fn(async () => ({ usable: false, reason: 'TrailBase admin table route answered 404' }));
    let now = Date.now();

    expect(await ensureBackendCapability({ probe, now: () => now })).toBe(false);
    expect(isBackendKnownUnavailable(now)).toBe(true);
    expect(getBackendToolDefinitions()).toEqual([]);

    now += BACKEND_CAPABILITY_TTL_MS + 1;
    expect(await ensureBackendCapability({ probe, now: () => now })).toBe(false);
    await vi.waitFor(() => expect(alerts.sendOpsAlert).toHaveBeenCalledTimes(1));
    expect(alerts.sendOpsAlert.mock.calls[0][0]).toMatchObject({ code: 'app_backend_unavailable' });
  });

  it('treats a throwing probe as unavailable instead of failing the caller', async () => {
    const probe = vi.fn(async () => { throw new Error('dns'); });
    await expect(ensureBackendCapability({ probe })).resolves.toBe(false);
  });

  it('does not page anyone when the control plane is simply not configured', async () => {
    const probe = vi.fn(async () => ({ usable: false, unconfigured: true, reason: 'CONTROL_PLANE_SECRET not configured' }));
    expect(await ensureBackendCapability({ probe })).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(alerts.sendOpsAlert).not.toHaveBeenCalled();
  });

  it('offers backend tools again once a fresh probe succeeds', async () => {
    let now = 1_000;
    markBackendUnavailable('create table failed (404): ', now);
    expect(isBackendKnownUnavailable(now)).toBe(true);

    now += BACKEND_CAPABILITY_TTL_MS + 1;
    const probe = vi.fn(async () => ({ usable: true, reason: 'ok' }));
    expect(await ensureBackendCapability({ probe, now: () => now })).toBe(true);
    expect(isBackendKnownUnavailable(now)).toBe(false);
    expect(getBackendToolDefinitions().length).toBeGreaterThan(0);
  });
});

describe('getBackendToolDefinitions', () => {
  it('offers nothing to a session whose backend already failed', () => {
    expect(getBackendToolDefinitions({ session: {} }).length).toBeGreaterThan(0);
    expect(getBackendToolDefinitions({ session: { backendUnavailable: true } })).toEqual([]);
  });
});
