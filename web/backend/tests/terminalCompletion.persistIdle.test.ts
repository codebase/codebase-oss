import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  persistSession: vi.fn(),
  debitBuildCredits: vi.fn().mockResolvedValue(undefined),
  sendRedactedProviderError: vi.fn(),
  captureError: vi.fn(),
  markBuildFailed: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../agent/sessionManager.js', () => ({
  persistSession: mocks.persistSession,
}));

vi.mock('../agent/build/creditDebiting.js', () => ({
  debitBuildCredits: mocks.debitBuildCredits,
}));

vi.mock('../agent/providerErrors.js', () => ({
  sendRedactedProviderError: mocks.sendRedactedProviderError,
}));

vi.mock('../lib/sentry.js', () => ({
  captureError: mocks.captureError,
}));

vi.mock('../services/freeTurnService.js', () => ({
  markBuildFailed: mocks.markBuildFailed,
}));

import {
  handleBuildTurnError,
  handleTerminalDoneEvent,
  persistBuildRuntimeIdle,
} from '../agent/nativeStream/terminalCompletion.js';

beforeEach(() => {
  vi.clearAllMocks();
});

function baseArgs(overrides: Record<string, unknown> = {}) {
  return {
    session: {
      sessionId: 'session-1',
      lastBuildFailure: null,
      model: 'test-model',
      _anonIdentifier: 'anon-1',
    },
    projectId: 'project-1',
    buildModel: 'test-model',
    isFollowUp: false,
    sendAll: vi.fn(),
    creditSystemActive: false,
    log: { warn: vi.fn(), error: vi.fn() },
    ...overrides,
  };
}

describe('terminal build completion persistence', () => {
  it('persists the terminal idle state after the build pipeline settles', async () => {
    const session = {
      sessionId: 'session-1',
      state: 'running',
      buildQueued: true,
      buildProgress: { phase: 'qa' },
    };
    mocks.persistSession.mockImplementationOnce(async () => {
      expect(session.state).toBe('idle');
      expect(session.buildQueued).toBe(false);
      expect(session.buildProgress).toBeNull();
    });

    await persistBuildRuntimeIdle(session);

    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
  });

  it('persists idle state after an aborted done event', async () => {
    const args = baseArgs({
      doneEvent: { reason: 'aborted' },
      abortCause: { code: 'user-stop', message: 'Stopped by user.' },
      currentBuildId: 'build-1',
      setPreviewState: vi.fn().mockResolvedValue(undefined),
    });

    await handleTerminalDoneEvent(args);

    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
    expect(mocks.markBuildFailed).toHaveBeenCalledWith('anon-1');
  });

  it('retains the last good preview after a zero-file follow-up is stopped', async () => {
    const setPreviewState = vi.fn();
    const args = baseArgs({
      doneEvent: { reason: 'aborted' },
      abortCause: { code: 'user-cancelled', message: 'Build stopped by user.' },
      currentBuildId: 'build-2',
      fileCount: 0,
      isFollowUp: true,
      setPreviewState,
    });

    await handleTerminalDoneEvent(args);

    expect(setPreviewState).not.toHaveBeenCalled();
    expect(args.sendAll).toHaveBeenCalledWith('stopped', {
      cause: 'user-cancelled',
      message: 'Build stopped by user.',
      previewState: { status: 'ready', retainedLastGood: true },
    });
  });

  it('does not claim a retained preview when cancellation preview restoration failed', async () => {
    const setPreviewState = vi.fn().mockResolvedValue(undefined);
    const session = {
      sessionId: 'session-1',
      lastBuildFailure: null,
      model: 'test-model',
      _anonIdentifier: 'anon-1',
      currentRoutingReceipt: {
        cancellationRollback: {
          restored: true,
          previewRestored: false,
        },
      },
    };
    const args = baseArgs({
      session,
      doneEvent: { reason: 'aborted' },
      abortCause: { code: 'user-cancelled', message: 'Build stopped by user.' },
      currentBuildId: 'build-2',
      fileCount: 0,
      isFollowUp: true,
      setPreviewState,
    });

    await handleTerminalDoneEvent(args);

    expect(args.sendAll).toHaveBeenCalledWith('stopped', {
      cause: 'user-cancelled',
      message: 'Build stopped by user.',
      previewState: expect.objectContaining({ status: 'failed' }),
    });
    expect(setPreviewState).toHaveBeenCalledWith(expect.objectContaining({
      previewState: expect.objectContaining({ status: 'failed' }),
    }));
  });

  it('persists idle state after a provider error done event', async () => {
    const args = baseArgs({
      doneEvent: { reason: 'error', error: new Error('provider failed') },
      abortCause: { code: 'error', message: 'Build failed.' },
      currentBuildId: 'build-1',
      setPreviewState: vi.fn().mockResolvedValue(undefined),
    });

    await handleTerminalDoneEvent(args);

    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
    expect(mocks.markBuildFailed).toHaveBeenCalledWith('anon-1');
    expect(mocks.sendRedactedProviderError).toHaveBeenCalledTimes(1);
    expect(args.sendAll).toHaveBeenCalledWith('done', {
      projectId: 'project-1',
      qaFailed: true,
      reason: 'model-error',
      previewState: { status: 'failed', reason: 'build-error' },
    });
  });

  it('fails a zero-file follow-up while retaining the previous preview', async () => {
    const setPreviewState = vi.fn();
    const args = baseArgs({
      doneEvent: { reason: 'error', error: new Error('System message must be at the beginning.') },
      abortCause: { code: 'error', message: 'Build failed.' },
      currentBuildId: 'build-2',
      fileCount: 0,
      isFollowUp: true,
      setPreviewState,
    });

    await handleTerminalDoneEvent(args);

    expect(setPreviewState).not.toHaveBeenCalled();
    expect(args.sendAll).toHaveBeenCalledWith('done', {
      projectId: 'project-1',
      qaFailed: true,
      reason: 'model-error',
      previewState: { status: 'ready', retainedLastGood: true },
    });
  });

  it('marks an unexpected terminal end as failed', async () => {
    const args = baseArgs({
      doneEvent: null,
    });

    await handleTerminalDoneEvent(args);

    expect(mocks.markBuildFailed).toHaveBeenCalledWith('anon-1');
    expect(args.sendAll).toHaveBeenCalledWith('done', {
      projectId: 'project-1',
      qaFailed: true,
      previewState: { status: 'failed', reason: 'unexpected-end' },
    });
  });

  it('persists idle state after an exception path', async () => {
    const args = baseArgs({
      error: new Error('stream failed'),
      abortCause: { code: 'error', message: 'Build failed.' },
    });

    await handleBuildTurnError(args);

    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
    expect(args.sendAll).toHaveBeenCalledWith('done', {
      projectId: 'project-1',
      qaFailed: true,
      previewState: { status: 'failed', reason: 'build-error' },
    });
  });

  it('keeps a wrapped user cancellation stopped and refreshes the restored follow-up preview', async () => {
    const abortController = new AbortController();
    const abortCause = { code: 'user-cancelled', message: 'Build stopped by user.' };
    abortController.abort(abortCause);
    const args = baseArgs({
      error: new Error('wrapped validation failure after abort'),
      abortCause,
      isFollowUp: true,
      session: {
        sessionId: 'session-1',
        lastBuildFailure: null,
        model: 'test-model',
        _anonIdentifier: 'anon-1',
        abortController,
        currentRoutingReceipt: {
          cancellationRollback: { restored: true, reason: 'restored', fileCount: 1 },
        },
      },
    });

    await handleBuildTurnError(args);

    expect(args.sendAll).toHaveBeenCalledWith('stopped', {
      cause: 'user-cancelled',
      message: 'Build stopped by user.',
      previewState: { status: 'ready', retainedLastGood: true },
    });
    expect(args.sendAll).not.toHaveBeenCalledWith('done', expect.anything());
    expect(mocks.sendRedactedProviderError).not.toHaveBeenCalled();
    expect(mocks.captureError).not.toHaveBeenCalled();
    expect(mocks.debitBuildCredits).toHaveBeenCalledWith(
      args.session,
      'test-model',
      true,
      args.sendAll,
      false,
      // A USER cancellation preserves the turn but bills the tokens actually
      // consumed (launch T0.6) — cancel-and-repeat is no longer free.
      { outcome: 'aborted', consumeTurn: false, chargeMetered: true },
      { log: args.log },
    );
  });
});
