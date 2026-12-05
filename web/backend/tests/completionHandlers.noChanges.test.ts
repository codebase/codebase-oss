import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  persistSession: vi.fn(),
  debitBuildCredits: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../agent/sessionManager.js', () => ({
  persistSession: mocks.persistSession,
}));

vi.mock('../agent/build/creditDebiting.js', () => ({
  debitBuildCredits: mocks.debitBuildCredits,
}));

import { handleSuccessfulBuild } from '../agent/nativeStream/completionHandlers.js';

beforeEach(() => {
  vi.clearAllMocks();
});

function baseArgs(overrides: Record<string, unknown> = {}): any {
  return {
    doneEvent: { reason: 'stuck_repetition', finalMessage: 'Done.' },
    session: {
      sessionId: 'session-1',
      qaReady: true,
      buildLedger: [],
    },
    projectId: 'project-1',
    projectDir: '/tmp/project-1',
    currentBuildId: 'build-1',
    fileCount: 0,
    buildModel: 'd4f',
    isFollowUp: true,
    sendAll: vi.fn(),
    creditSystemActive: true,
    allTools: [],
    setPreviewState: vi.fn().mockResolvedValue(undefined),
    log: { info: vi.fn(), warn: vi.fn() },
    ...overrides,
  };
}

describe('zero-change build completion', () => {
  it('fails an edit follow-up, keeps the last preview, and does not charge', async () => {
    const args = baseArgs();

    await handleSuccessfulBuild(args as any);

    expect(args.session.lastBuildFailure).toMatchObject({ reason: 'no-changes' });
    expect(args.setPreviewState).not.toHaveBeenCalled();
    expect(args.sendAll).toHaveBeenCalledWith('done', expect.objectContaining({
      qaFailed: true,
      reason: 'no-changes',
      previewState: { status: 'ready', retainedLastGood: true },
    }));
    expect(mocks.debitBuildCredits).toHaveBeenCalledWith(
      args.session,
      'd4f',
      true,
      args.sendAll,
      true,
      { outcome: 'incomplete', consumeTurn: false },
      { log: args.log },
    );
    expect(mocks.persistSession).toHaveBeenCalledWith('session-1');
  });

  it('marks an empty initial build preview as failed', async () => {
    const args = baseArgs({
      doneEvent: { reason: 'complete', finalMessage: 'Your site is ready.' },
      isFollowUp: false,
    });

    await handleSuccessfulBuild(args as any);

    expect(args.session.qaReady).toBe(false);
    expect(args.setPreviewState).toHaveBeenCalledWith({
      projectId: 'project-1',
      previewState: expect.objectContaining({ status: 'failed' }),
    });
  });
});
