import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockCheckBuildAllowed,
  mockIsCreditSystemAvailable,
  mockPersistBuildRuntimeIdle,
  mockSettleProjectStatus,
  mockCanStartBuild,
  mockFlag,
} = vi.hoisted(() => ({
  mockCheckBuildAllowed: vi.fn(),
  mockIsCreditSystemAvailable: vi.fn(),
  mockPersistBuildRuntimeIdle: vi.fn(),
  mockSettleProjectStatus: vi.fn(),
  mockCanStartBuild: vi.fn(),
  mockFlag: vi.fn(),
}));

vi.mock('../lib/env.js', () => ({
  env: { DEV_PASS: 'kaspadev-knows-2-half-sized-men-are-still-one-man' },
  flag: (...args: unknown[]) => mockFlag(...args),
}));

vi.mock('../services/creditService.js', () => ({
  checkBuildAllowed: (...args: unknown[]) => mockCheckBuildAllowed(...args),
  isCreditSystemAvailable: (...args: unknown[]) => mockIsCreditSystemAvailable(...args),
}));

vi.mock('../agent/buildEventSink.js', () => ({ emitBuildEvent: vi.fn() }));
vi.mock('../agent/nativeStream/terminalCompletion.js', () => ({
  persistBuildRuntimeIdle: (...args: unknown[]) => mockPersistBuildRuntimeIdle(...args),
}));
vi.mock('../agent/nativeStream/convexProjectMutations.js', () => ({
  settleProjectStatus: (...args: unknown[]) => mockSettleProjectStatus(...args),
}));
vi.mock('../services/freeTurnService.js', () => ({
  canStartBuild: (...args: unknown[]) => mockCanStartBuild(...args),
}));

import {
  runBuildAccessGates,
} from '../agent/nativeStream/accessGates.js';
import { anonymousBuildIdentifier, anonymousIpDayIdentifier } from '../lib/anonymousBuildIdentity.js';

describe('runBuildAccessGates', () => {
  beforeEach(() => {
    mockCheckBuildAllowed.mockReset();
    mockIsCreditSystemAvailable.mockReset();
    mockIsCreditSystemAvailable.mockResolvedValue(true);
    mockCheckBuildAllowed.mockResolvedValue({ allowed: true });
    mockPersistBuildRuntimeIdle.mockReset();
    mockPersistBuildRuntimeIdle.mockResolvedValue(undefined);
    mockSettleProjectStatus.mockReset();
    mockSettleProjectStatus.mockResolvedValue(true);
    mockCanStartBuild.mockReset();
    mockCanStartBuild.mockResolvedValue({ allowed: true, reason: 'first-build' });
    mockFlag.mockReset();
    mockFlag.mockReturnValue(true);
  });

  it('keeps the one-free-build gate even with FEATURE_FIRST_BUILD_FREE off: there is no anonymous turn pool (audit §4)', async () => {
    mockFlag.mockReturnValue(false);
    mockCanStartBuild.mockResolvedValue({ allowed: false, reason: 'first-build-consumed' });
    const { emitBuildEvent } = await import('../agent/buildEventSink.js');
    const eventSink = { send: vi.fn() };

    const result = await runBuildAccessGates({
      session: { userId: 'anon_browser-z', _anonCookieId: 'cookieZZZZZZZZZZZZZZZZ', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink,
      log: { warn: vi.fn() },
    });

    expect(result.halted).toBe(true);
    expect(mockCanStartBuild).toHaveBeenCalled();
    expect(emitBuildEvent).not.toHaveBeenCalledWith(eventSink, 'free-turns-updated', expect.anything());
  });

  it('keys the free build on the signed cookie, never the browser-chosen anon id', async () => {
    // Same cookie, rotated anon_* ids: one identity. This rotation used to
    // mint a fresh free build per value.
    const first = { userId: 'anon_browser-a', _anonCookieId: 'cookieAAAAAAAAAAAAAAAA', _clientIp: '203.0.113.10', model: 'd4f' };
    const rotated = { userId: 'anon_browser-zzz', _anonCookieId: 'cookieAAAAAAAAAAAAAAAA', _clientIp: '203.0.113.10', model: 'd4f' };

    for (const session of [first, rotated]) {
      const result = await runBuildAccessGates({ session, eventSink: { send: vi.fn() }, log: { warn: vi.fn() } });
      expect(result).toMatchObject({ halted: false, isAnon: true });
    }

    const expectedId = anonymousBuildIdentifier('cookieAAAAAAAAAAAAAAAA');
    expect(mockCanStartBuild.mock.calls.map((c) => c[0])).toEqual([expectedId, expectedId]);
    expect((first as any)._anonIdentifier).toBe(expectedId);
    expect((rotated as any)._anonIdentifier).toBe(expectedId);
  });

  it('counts every new anonymous identity against its client IP for the day', async () => {
    await runBuildAccessGates({
      session: { userId: 'anon_a', _anonCookieId: 'cookieAAAAAAAAAAAAAAAA', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink: { send: vi.fn() },
      log: { warn: vi.fn() },
    });
    expect(mockCanStartBuild).toHaveBeenCalledWith(
      anonymousBuildIdentifier('cookieAAAAAAAAAAAAAAAA'),
      { ipDayIdentifier: anonymousIpDayIdentifier('203.0.113.10'), ipDayLimit: 2 },
    );
  });

  it('refuses with a sign-in prompt once the network spent its free builds today', async () => {
    mockCanStartBuild.mockResolvedValue({ allowed: false, reason: 'ip-daily-cap' });
    const { emitBuildEvent } = await import('../agent/buildEventSink.js');
    const eventSink = { send: vi.fn() };
    const result = await runBuildAccessGates({
      session: { userId: 'anon_c', _anonCookieId: 'cookieCCCCCCCCCCCCCCCC', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink,
      log: { warn: vi.fn() },
    });
    expect(result.halted).toBe(true);
    expect(emitBuildEvent).toHaveBeenCalledWith(eventSink, 'error', expect.objectContaining({
      errorType: 'auth_required',
      reason: 'ip-daily-cap',
    }));
  });

  it('refuses an anonymous build that carries no signed cookie at all', async () => {
    const { emitBuildEvent } = await import('../agent/buildEventSink.js');
    const eventSink = { send: vi.fn() };
    const result = await runBuildAccessGates({
      session: { userId: 'anon_browser-a', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink,
      log: { warn: vi.fn() },
    });
    expect(result.halted).toBe(true);
    expect(mockCanStartBuild).not.toHaveBeenCalled();
    expect(emitBuildEvent).toHaveBeenCalledWith(eventSink, 'error', expect.objectContaining({
      errorType: 'auth_required',
      reason: 'anonymous-identity-missing',
    }));
  });

  it('blocks the second anonymous build and points at saving the project (B3)', async () => {
    mockCanStartBuild.mockResolvedValue({ allowed: false, reason: 'first-build-consumed' });
    const eventSink = { send: vi.fn() };
    const { emitBuildEvent } = await import('../agent/buildEventSink.js');

    const result = await runBuildAccessGates({
      session: { userId: 'anon_browser-a', _anonCookieId: 'cookieAAAAAAAAAAAAAAAA', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink,
      log: { warn: vi.fn() },
    });

    expect(result.halted).toBe(true);
    expect(mockCheckBuildAllowed).not.toHaveBeenCalled();
    expect(emitBuildEvent).toHaveBeenCalledWith(eventSink, 'error', expect.objectContaining({
      errorType: 'auth_required',
      reason: 'first-build-consumed',
      message: expect.stringMatching(/first build was free/i),
    }));
  });

  it('refuses anonymous builds when the free-build check is unavailable or throws (B3)', async () => {
    const { emitBuildEvent } = await import('../agent/buildEventSink.js');
    mockCanStartBuild.mockResolvedValue({ allowed: true, reason: 'convex-unavailable' });
    expect((await runBuildAccessGates({
      session: { userId: 'anon_browser-a', _anonCookieId: 'cookieAAAAAAAAAAAAAAAA', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink: { send: vi.fn() }, log: { warn: vi.fn() },
    })).halted).toBe(true);

    mockCanStartBuild.mockRejectedValue(new Error('ECONNREFUSED'));
    expect((await runBuildAccessGates({
      session: { userId: 'anon_browser-b', _anonCookieId: 'cookieBBBBBBBBBBBBBBBB', _clientIp: '203.0.113.10', model: 'd4f' },
      eventSink: { send: vi.fn() }, log: { warn: vi.fn() },
    })).halted).toBe(true);
    expect(emitBuildEvent).toHaveBeenCalledWith(expect.anything(), 'error', expect.objectContaining({ errorType: 'service_unavailable' }));
  });

  it('keeps signed-in credit checks active even when DEV_PASS is configured', async () => {
    const result = await runBuildAccessGates({
      session: { userId: 'user-1', model: 'd4f' },
      eventSink: { send: vi.fn() },
      log: { warn: vi.fn() },
    });

    expect(result).toMatchObject({ halted: false, isAnon: false, creditSystemActive: true });
    expect(mockIsCreditSystemAvailable).toHaveBeenCalledOnce();
    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('user-1', 'd4f', { reserveSessionId: undefined });
  });

  it('records and settles a denied signed-in build as failed', async () => {
    mockCheckBuildAllowed.mockResolvedValue({ allowed: false, reason: 'active-project cap reached (1)' });
    const session: any = { userId: 'user-1', projectId: 'project-1', model: 'd4f' };

    const result = await runBuildAccessGates({
      session,
      eventSink: { send: vi.fn() },
      log: { warn: vi.fn() },
    });

    expect(result.halted).toBe(true);
    expect(session.lastBuildOutcome).toMatchObject({
      status: 'failed',
      reason: 'credit_limit',
      error: 'active-project cap reached (1)',
    });
    expect(mockSettleProjectStatus).toHaveBeenCalledWith(session, 'error', expect.any(Object));
    expect(mockPersistBuildRuntimeIdle).toHaveBeenCalledWith(session);
  });

  it('admits a signed-in build by reserving an in-flight slot under its session id (T1.8)', async () => {
    const session: any = { userId: 'user-1', sessionId: 'session-42', model: 'd4f' };

    const result = await runBuildAccessGates({ session, eventSink: { send: vi.fn() }, log: { warn: vi.fn() } });

    expect(result.halted).toBe(false);
    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('user-1', 'd4f', { reserveSessionId: 'session-42' });
    expect(session._buildReserved).toBe(true);
  });

  it('admits a new signed-in account on its credit grant with no grace side effect (audit §4)', async () => {
    mockCheckBuildAllowed.mockResolvedValue({ allowed: true, creditsRemaining: 1000, usedFirstBuildGrace: true });
    const session: any = { userId: 'user-new', sessionId: 'session-1', model: 'd4f' };

    // The credit-service mock exports no grace mutation: reaching for one (the
    // old usedFirstBuildGrace branch) would throw and reject the gate.
    const result = await runBuildAccessGates({ session, eventSink: { send: vi.fn() }, log: { warn: vi.fn() } });

    expect(result.halted).toBe(false);
    expect(session._buildReserved).toBe(true);
  });

  it('fails CLOSED for signed-in users when the billing check itself errors (T1.8)', async () => {
    mockCheckBuildAllowed.mockRejectedValue(new Error('ECONNREFUSED convex'));
    const eventSink = { send: vi.fn() };
    const session: any = { userId: 'user-1', projectId: 'project-1', model: 'd4f' };

    const result = await runBuildAccessGates({ session, eventSink, log: { warn: vi.fn() } });

    expect(result.halted).toBe(true);
    expect(session.lastBuildOutcome).toMatchObject({ status: 'failed', reason: 'billing_unavailable' });
    expect(session.lastBuildOutcome.error).toMatch(/temporarily unavailable/i);
    expect(mockSettleProjectStatus).toHaveBeenCalledWith(session, 'error', expect.any(Object));
  });

  it('fails CLOSED for signed-in users when the credit system availability probe errors', async () => {
    mockIsCreditSystemAvailable.mockRejectedValue(new Error('convex query failed (attempt 3/3)'));
    const session: any = { userId: 'user-1', projectId: 'project-1', model: 'd4f' };

    const result = await runBuildAccessGates({ session, eventSink: { send: vi.fn() }, log: { warn: vi.fn() } });

    expect(result.halted).toBe(true);
    expect(session.lastBuildOutcome.error).toMatch(/temporarily unavailable/i);
    expect(mockCheckBuildAllowed).not.toHaveBeenCalled();
  });

  it('keeps builds free when billing is simply not configured (probe returns false)', async () => {
    mockIsCreditSystemAvailable.mockResolvedValue(false);

    const result = await runBuildAccessGates({
      session: { userId: 'user-1', model: 'd4f' },
      eventSink: { send: vi.fn() },
      log: { warn: vi.fn() },
    });

    expect(result).toMatchObject({ halted: false, creditSystemActive: false });
    expect(mockCheckBuildAllowed).not.toHaveBeenCalled();
  });

  it('keeps the full build gate authoritative after a Pro substitution', async () => {
    mockCheckBuildAllowed.mockResolvedValue({
      allowed: false,
      reason: 'active-project cap reached (1)',
    });
    const session: any = {
      userId: 'user-1',
      projectId: 'project-2',
      model: 'deepseek-v4-pro',
      provider: 'deepseek',
    };

    const result = await runBuildAccessGates({
      session,
      eventSink: { send: vi.fn() },
      log: { warn: vi.fn() },
    });

    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('user-1', 'deepseek-v4-pro', expect.any(Object));
    expect(result.halted).toBe(true);
    expect(session.lastBuildOutcome).toMatchObject({
      status: 'failed',
      reason: 'credit_limit',
      error: 'active-project cap reached (1)',
    });
  });

  it('keeps the full build gate authoritative after a cloud Flash substitution', async () => {
    mockCheckBuildAllowed.mockResolvedValue({
      allowed: false,
      reason: 'active-project cap reached (1)',
    });
    const session: any = {
      userId: 'user-1',
      projectId: 'project-3',
      model: 'deepseek-v4-flash',
      provider: 'deepseek',
    };

    const result = await runBuildAccessGates({
      session,
      eventSink: { send: vi.fn() },
      log: { warn: vi.fn() },
    });

    expect(mockCheckBuildAllowed).toHaveBeenCalledWith('user-1', 'deepseek-v4-flash', expect.any(Object));
    expect(result.halted).toBe(true);
    expect(session.lastBuildOutcome).toMatchObject({
      status: 'failed',
      reason: 'credit_limit',
      error: 'active-project cap reached (1)',
    });
  });
});
