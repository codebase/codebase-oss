import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// @ts-expect-error — plain JS module
import { maybeAutoFixPreviewErrors } from '../ws/handler.js';

const originalAutoFixFlag = process.env.FEATURE_PREVIEW_RUNTIME_AUTOFIX;

function makeSession(overrides: Record<string, unknown> = {}): Record<string, any> {
  return {
    sessionId: 's1',
    userId: 'u1',
    state: 'idle',
    buildCount: 1,
    _lastBuildTime: 1_000,
    previewErrors: [
      {
        type: 'runtime',
        message: 'ReferenceError: Widget is not defined',
        source: 'src/App.jsx',
        line: 12,
        col: 8,
      },
    ],
    ...overrides,
  };
}

describe('preview runtime auto-fix', () => {
  beforeEach(() => {
    delete process.env.FEATURE_PREVIEW_RUNTIME_AUTOFIX;
  });

  afterEach(() => {
    if (originalAutoFixFlag === undefined) {
      delete process.env.FEATURE_PREVIEW_RUNTIME_AUTOFIX;
    } else {
      process.env.FEATURE_PREVIEW_RUNTIME_AUTOFIX = originalAutoFixFlag;
    }
  });

  it('is disabled by default so runtime telemetry cannot enqueue builds', () => {
    const enqueueBuildFn = vi.fn();

    const queued = maybeAutoFixPreviewErrors({}, makeSession(), 's1', {
      enqueueBuildFn,
      sendFn: vi.fn(),
      now: () => 2_000,
    });

    expect(queued).toBe(false);
    expect(enqueueBuildFn).not.toHaveBeenCalled();
  });

  it('tells the live session sockets when the fix could not be queued', async () => {
    const stale = { readyState: 3, send: vi.fn() };
    const live = { readyState: 1, send: vi.fn() };
    const session = makeSession({ wsClients: new Set([live]) });
    const refusal = Object.assign(new Error('A build is already running for this account.'), { code: 'user_active_limit' });

    maybeAutoFixPreviewErrors(stale, session, 's1', {
      autoFixEnabled: true,
      enqueueBuildFn: vi.fn().mockRejectedValue(refusal),
      now: () => 2_000,
    });
    await vi.waitFor(() => expect(session._autoFixInProgress).toBe(false));

    expect(stale.send).not.toHaveBeenCalled();
    const sent = live.send.mock.calls.map((call: [string]) => JSON.parse(call[0]));
    expect(sent.map((m: { type: string }) => m.type)).toEqual(['auto-fix-started', 'error']);
    expect(sent[1]).toMatchObject({ errorType: 'auto_fix_not_started', reason: 'user_active_limit' });
    expect(session.state).toBe('idle');
  });

  it('keeps the auto-fix lock after BullMQ accepts the job', async () => {
    const session = makeSession();
    const enqueueBuildFn = vi.fn().mockResolvedValue({ id: 'job-1' });
    const sendFn = vi.fn();

    const queued = maybeAutoFixPreviewErrors({}, session, 's1', {
      autoFixEnabled: true,
      enqueueBuildFn,
      sendFn,
      now: () => 2_000,
    });
    await Promise.resolve();

    expect(queued).toBe(true);
    expect(session._autoFixInProgress).toBe(true);
    expect(enqueueBuildFn).toHaveBeenCalledWith(
      's1',
      expect.stringContaining('Fix these errors'),
      { userId: 'u1', trafficClass: 'organic' },
    );
    expect(sendFn).toHaveBeenCalledWith(
      {},
      'auto-fix-started',
      expect.objectContaining({ errorCount: 1 }),
    );
  });

  it('does not queue the same error signature again during cooldown', () => {
    const session = makeSession();
    const enqueueBuildFn = vi.fn().mockResolvedValue({ id: 'job-1' });

    expect(maybeAutoFixPreviewErrors({}, session, 's1', {
      autoFixEnabled: true,
      enqueueBuildFn,
      sendFn: vi.fn(),
      now: () => 2_000,
    })).toBe(true);

    session._autoFixInProgress = false;
    session._autoFixStartedAt = null;

    expect(maybeAutoFixPreviewErrors({}, session, 's1', {
      autoFixEnabled: true,
      enqueueBuildFn,
      sendFn: vi.fn(),
      now: () => 3_000,
    })).toBe(false);
    expect(enqueueBuildFn).toHaveBeenCalledTimes(1);
  });

  it('caps automatic runtime fixes per session', () => {
    const enqueueBuildFn = vi.fn();
    const session = makeSession({
      _autoFixRuntime: { total: 3, bySignature: {} },
    });

    const queued = maybeAutoFixPreviewErrors({}, session, 's1', {
      autoFixEnabled: true,
      enqueueBuildFn,
      sendFn: vi.fn(),
      now: () => 2_000,
    });

    expect(queued).toBe(false);
    expect(enqueueBuildFn).not.toHaveBeenCalled();
  });

  it('treats failed resource loads as preview-fix evidence', () => {
    const enqueueBuildFn = vi.fn().mockResolvedValue({ id: 'job-1' });
    const session = makeSession({
      previewErrors: [{
        type: 'resource',
        message: 'Failed to load script: layout-deadbeef.js',
        source: 'layout-deadbeef.js',
        line: 0,
        col: 0,
      }],
    });

    const queued = maybeAutoFixPreviewErrors({}, session, 's1', {
      autoFixEnabled: true,
      enqueueBuildFn,
      sendFn: vi.fn(),
      now: () => 2_000,
    });

    expect(queued).toBe(true);
    expect(enqueueBuildFn).toHaveBeenCalledWith(
      's1',
      expect.stringContaining('Failed to load script'),
      { userId: 'u1', trafficClass: 'organic' },
    );
  });
});
