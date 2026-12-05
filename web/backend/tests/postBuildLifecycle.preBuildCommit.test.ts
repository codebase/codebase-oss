import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  order: [] as string[],
  execSync: vi.fn(),
  gitCommit: vi.fn(),
  completeProject: vi.fn().mockResolvedValue(undefined),
  persistSession: vi.fn(),
  persistArchitectureGraph: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('child_process', () => ({ execSync: mocks.execSync }));

vi.mock('../agent/buildHelpers.js', () => ({
  gitCommit: (...args: unknown[]) => {
    mocks.order.push('gitCommit');
    return mocks.gitCommit(...args);
  },
}));

vi.mock('../services/projectService.js', () => ({
  projectService: { completeProject: mocks.completeProject },
}));

vi.mock('../agent/sessionManager.js', () => ({ persistSession: mocks.persistSession }));
vi.mock('../ws/architectureGraph.js', () => ({
  persistArchitectureGraph: mocks.persistArchitectureGraph,
}));
vi.mock('../lib/sentry.js', () => ({ captureError: vi.fn() }));
vi.mock('../agent/build/timelinePhases.js', () => ({
  startBuildTimelinePhase: vi.fn(),
  finishBuildTimelinePhase: vi.fn(),
}));
vi.mock('../agent/build/postBuildBundler.js', () => ({ runPostBuildBundler: vi.fn() }));

import { completeProjectAndCommit } from '../agent/nativeStream/postBuildLifecycle.js';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.order.length = 0;
  mocks.execSync.mockImplementation(() => {
    mocks.order.push('rev-parse');
    return 'abc123def456\n';
  });
});

function args(overrides: Record<string, unknown> = {}): any {
  return {
    session: { sessionId: 'session-1', originalPrompt: 'a kanban board' },
    projectId: 'project-1',
    projectDir: '/tmp/project-1',
    isFollowUp: false,
    log: { info: vi.fn(), warn: vi.fn() },
    ...overrides,
  };
}

describe('completeProjectAndCommit pre-build commit capture (bd code-pta8)', () => {
  it('records the pre-build HEAD', async () => {
    const a = args();

    await completeProjectAndCommit(a);

    expect(a.session.preBuildCommitHash).toBe('abc123def456');
  });

  it('reads HEAD before the build commit, not after', async () => {
    // Ordering is the whole point: read it afterwards and the hash is the build
    // commit itself, so a rollback resets to the failed candidate. Reading it
    // via HEAD~1 later is what discarded the user's last good build whenever
    // gitCommit turned out to be a no-op.
    await completeProjectAndCommit(args());

    expect(mocks.order).toEqual(['rev-parse', 'gitCommit']);
  });

  it('falls back to null when HEAD cannot be read, never a stale hash', async () => {
    mocks.execSync.mockImplementation(() => {
      throw new Error('not a git repository');
    });
    const a = args({
      session: { sessionId: 'session-1', preBuildCommitHash: 'stale-from-last-turn' },
    });

    await completeProjectAndCommit(a);

    // Assigned unconditionally, so a previous turn's hash can never be
    // preferred over the HEAD~1 fallback in the repair loop.
    expect(a.session.preBuildCommitHash).toBeNull();
  });

  it('overwrites a previous turn hash on a follow-up build', async () => {
    const a = args({
      isFollowUp: true,
      session: {
        sessionId: 'session-1',
        lastFollowUpPrompt: 'add dark mode',
        preBuildCommitHash: 'previous-turn-sha',
      },
    });

    await completeProjectAndCommit(a);

    expect(a.session.preBuildCommitHash).toBe('abc123def456');
  });

  it('keeps the first capture when the same turn commits again (timeout salvage)', async () => {
    const session: any = { sessionId: 'session-1', buildCount: 3, originalPrompt: 'x' };
    await completeProjectAndCommit(args({ session }));
    // The salvage re-runs the success path after the failed candidate was
    // committed; HEAD now points at that candidate.
    mocks.execSync.mockImplementation(() => 'failedcandidate999\n');
    await completeProjectAndCommit(args({ session }));

    expect(session.preBuildCommitHash).toBe('abc123def456');

    session.buildCount = 4;
    await completeProjectAndCommit(args({ session }));
    expect(session.preBuildCommitHash).toBe('failedcandidate999');
  });
});
