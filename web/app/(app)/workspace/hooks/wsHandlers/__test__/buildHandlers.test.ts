/**
 * Unit tests for wsHandlers/buildHandlers.ts
 * Tier 2 — WS handlers tested with mock context
 */
import { describe, it, expect, vi } from 'vitest';
import { createMockContext } from './mockContext';
import {
  handleFollowUpBuildStarted,
  handlePhaseStarted,
  handleTaskCreated,
  handleTaskCompleted,
  handleToolExecuting,
  handleToolCompleted,
  handlePlanningOrProgress,
  handleThinking,
  handleHeartbeat,
  handleStopped,
  handleCompleteOrDone,
  handleCompletion,
  resetCompletionDedup,
  handleSteeringQueue,
  handleSteeringRejected,
  handlePreviewReadyEarly,
  handlePreviewContentStarted,
  handleQualityPass,
  handleCompletionSummary,
  handlePreviewReload,
  handlePreviewDegraded,
  qualityPassFinishedLine,
} from '../buildHandlers';

vi.mock('@mantine/notifications', () => ({
  notifications: { show: vi.fn() },
}));

describe('handleFollowUpBuildStarted', () => {
  it('should reset build state and add follow-up timeline message', () => {
    const ctx = createMockContext();
    handleFollowUpBuildStarted({ title: 'Making changes...' }, ctx);
    expect(ctx.setProgressSteps).toHaveBeenCalledWith([]);
    expect(ctx.setBuildLog).toHaveBeenCalledWith([]);
    expect(ctx.setPreviewErrors).toHaveBeenCalledWith([]);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(false);
    expect(ctx.setMessages).toHaveBeenCalled();
  });

  it('should freeze existing unfrozen timeline messages', () => {
    const ctx = createMockContext({
      progressStepsRef: { current: ['Step 1'] },
      timelineSubtitleRef: { current: 'Sub' },
      latestNarrationRef: { current: 'Narr' },
    });
    handleFollowUpBuildStarted({}, ctx);
    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: 'assistant'; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    const existingMsg = {
      id: 'prev',
      role: 'assistant' as const,
      content: JSON.stringify({ type: 'follow-up-timeline' }),
      timestamp: '2024',
    };
    const result = setterFn([existingMsg]);
    // First message should be frozen, second is new
    const frozenContent = JSON.parse(result[0]!.content);
    expect(frozenContent._frozen).toBe(true);
    expect(frozenContent._steps).toEqual(['Step 1']);
    expect(result.length).toBe(2);
  });
});

describe('handlePhaseStarted', () => {
  it('should add phase log entry', () => {
    const ctx = createMockContext();
    handlePhaseStarted({ phaseName: 'Building', phaseDescription: 'Setting up project' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('phase', 'Building', 'Setting up project');
  });

  it('should use default text when phaseName is missing', () => {
    const ctx = createMockContext();
    handlePhaseStarted({}, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('phase', 'New phase', undefined);
  });
});

describe('handleTaskCreated', () => {
  it('should add task log with pending status', () => {
    const ctx = createMockContext();
    handleTaskCreated({ content: 'Creating files' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('task', 'Creating files', undefined, 'pending');
  });
});

describe('handleTaskCompleted', () => {
  it('should add task log with done status', () => {
    const ctx = createMockContext();
    handleTaskCompleted({ content: 'Files created' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('task', 'Files created', undefined, 'done');
  });
});

describe('handleToolExecuting', () => {
  it('retains native toolArgs so the live activity names the file being read', () => {
    const ctx = createMockContext();
    handleToolExecuting({ toolName: 'read_file', toolArgs: { path: 'src/App.tsx' }, progressStep: 'Reading App.tsx' }, ctx);
    const logCall = (ctx.addLog as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(logCall[1]).toContain('App.tsx');
    expect(logCall[2]).toContain('src/App.tsx');
    const setter = (ctx.setToolExecutions as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(setter([])[0].args).toEqual({ path: 'src/App.tsx' });
  });

  it('should add progress step if unique', () => {
    const ctx = createMockContext();
    handleToolExecuting({ toolName: 'write_file', progressStep: 'Writing index.html' }, ctx);
    expect(ctx.setProgressSteps).toHaveBeenCalled();
    // Verify the step is added
    const setterFn = (ctx.setProgressSteps as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: string[]) => string[];
    const result = setterFn([]);
    expect(result).toContain('Writing index.html');
  });

  it('should not add duplicate progress steps', () => {
    const ctx = createMockContext();
    handleToolExecuting({ toolName: 'write_file', progressStep: 'Step A' }, ctx);
    const setterFn = (ctx.setProgressSteps as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: string[]) => string[];
    const result = setterFn(['Step A']);
    expect(result).toEqual(['Step A']); // unchanged
  });

  it('should add tool execution entry', () => {
    const ctx = createMockContext();
    handleToolExecuting({ toolName: 'shell', args: { command: 'ls' } }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(false);
    expect(ctx.setToolExecutions).toHaveBeenCalled();
    expect(ctx.addLog).toHaveBeenCalled();
  });

  it('should skip when toolName is missing', () => {
    const ctx = createMockContext();
    handleToolExecuting({}, ctx);
    expect(ctx.setToolExecutions).not.toHaveBeenCalled();
  });
});

describe('handleToolCompleted', () => {
  it('preserves an explicitly failed tool outcome for file activity', () => {
    const ctx = createMockContext();
    handleToolCompleted({ toolName: 'edit_file', success: false, result: 'No matching text' }, ctx);
    const update = (ctx.setToolExecutions as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(update([{ id: 'e1', name: 'edit_file', status: 'executing', args: { path: 'src/App.tsx' } }])[0].status).toBe('error');
  });
  it('should update tool execution status and add log', () => {
    const ctx = createMockContext();
    handleToolCompleted({ toolName: 'write_file', result: 'ok' }, ctx);
    expect(ctx.setToolExecutions).toHaveBeenCalled();
    expect(ctx.addLog).toHaveBeenCalled();
    const logCall = (ctx.addLog as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(logCall[0]).toBe('tool');
    expect(logCall[1]).toContain('Wrote a file');
    expect(logCall[2]).toBe('ok');
    expect(logCall[3]).toBe('done');
  });

  it('should skip when toolName is missing', () => {
    const ctx = createMockContext();
    handleToolCompleted({}, ctx);
    expect(ctx.addLog).not.toHaveBeenCalled();
  });
});

describe('handlePlanningOrProgress', () => {
  it('should set current progress step with cleaned message', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({ message: 'Setting up project structure' }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(false);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Setting up project structure');
  });

  it('should strip thinking tags from messages', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({ message: '<thinking>internal</thinking>Visible message' }, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Visible message');
  });

  it('should filter build noise to log instead of timeline', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({ message: 'dist/assets/index-abc123.js  45.2 kB' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('info', expect.any(String));
    // Should NOT update progress step for build noise
    expect(ctx.setCurrentProgressStep).not.toHaveBeenCalled();
  });

  it('should replace raw turn counters with generic message', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({ message: 'Turn 3/10' }, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Working...');
  });

  it('should handle missing message gracefully', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({}, ctx);
    expect(ctx.setCurrentProgressStep).not.toHaveBeenCalled();
  });

  it('refreshes the iframe after the backend confirms a Next preview restart', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: 'Updated preview is ready.',
      data: 'next-preview-refresh',
    }, ctx);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalledOnce();
  });

  it('does not refresh the iframe while the Next preview is still restarting', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: 'Refreshing the Next.js preview for final checks...',
      data: 'next-preview-restarting',
    }, ctx);
    expect(ctx.setPreviewRefreshKey).not.toHaveBeenCalled();
  });

  it('refreshes the iframe after a static preview passes its runnable checkpoint', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: 'Updated preview is ready.',
      data: 'static-preview-refresh',
    }, ctx);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalledOnce();
  });

  it('replaces provider wait heartbeats instead of growing the timeline', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: 'Still waiting for an available model slot - 1m 00s elapsed - 1 build ahead',
      queueKind: 'provider',
    }, ctx);
    const setter = (ctx.setProgressSteps as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: string[]) => string[];
    expect(setter([
      'Planning the app',
      'Waiting for an available model slot - 2 builds ahead',
    ])).toEqual([
      'Planning the app',
      'Still waiting for an available model slot - 1m 00s elapsed - 1 build ahead',
    ]);
  });

  it('replaces build-queue position updates instead of stacking them', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: "You're in line — position 1 of 3, under a minute to start.",
      data: 'Build queued',
      queueKind: 'build-queue',
    }, ctx);
    const setter = (ctx.setProgressSteps as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: string[]) => string[];
    expect(setter([
      'Planning the app',
      "You're in line — position 2 of 3, about 2 min to start.",
    ])).toEqual([
      'Planning the app',
      "You're in line — position 1 of 3, under a minute to start.",
    ]);
    // The first position update appends; there is nothing to replace yet.
    expect(setter(['Planning the app'])).toEqual([
      'Planning the app',
      "You're in line — position 1 of 3, under a minute to start.",
    ]);
  });

  it('replaces a labelled queue update such as a preview fix in line', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: 'Preview fix is in line — position 1 of 2, under a minute to start.',
      queueKind: 'build-queue',
    }, ctx);
    const setter = (ctx.setProgressSteps as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: string[]) => string[];
    expect(setter(['Preview fix is in line — position 2 of 2, about 2 min to start.'])).toEqual([
      'Preview fix is in line — position 1 of 2, under a minute to start.',
    ]);
  });

  it('does not revive generating state for terminal QA progress', () => {
    const ctx = createMockContext();
    handlePlanningOrProgress({
      message: 'Build needs attention — showing the last working preview when available. See the preview panel for details.',
      data: 'qa-failed',
    }, ctx);
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
    expect(ctx.setBuildCompleted).not.toHaveBeenCalled();
  });
});

describe('handleThinking', () => {
  // handleThinking deliberately does NOT touch currentProgressStep — the
  // implementation comment explains it caused the left panel to jump
  // every time the model toggled thinking mode. The contract now is to
  // funnel deltas into the streaming narration buffer instead.
  it('appends string deltas to streamingNarration', () => {
    const ctx = createMockContext();
    handleThinking({ data: 'hello ' }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(false);
    expect(ctx.setStreamingNarration).toHaveBeenCalled();
    expect(ctx.setCurrentProgressStep).not.toHaveBeenCalled();
  });

  it('is a no-op when delta is missing or non-string', () => {
    const ctx = createMockContext();
    handleThinking({}, ctx);
    handleThinking({ data: 42 } as unknown as Parameters<typeof handleThinking>[0], ctx);
    expect(ctx.setStreamingNarration).not.toHaveBeenCalled();
    expect(ctx.setCurrentProgressStep).not.toHaveBeenCalled();
  });
});

describe('handleHeartbeat', () => {
  it('sets a phase label without freezing a point-in-time elapsed value', () => {
    const ctx = createMockContext();
    handleHeartbeat({ elapsedMs: 12_500, phase: 'building' }, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Working');
  });

  it('does NOT touch currentProgressStep once real steps have arrived', () => {
    const ctx = createMockContext({
      progressStepsRef: { current: ['Editing src/App.tsx'] },
    });
    handleHeartbeat({ elapsedMs: 5_000, phase: 'building' }, ctx);
    expect(ctx.setCurrentProgressStep).not.toHaveBeenCalled();
  });

  it('maps phase strings to friendly labels', () => {
    const ctx = createMockContext();
    handleHeartbeat({ elapsedMs: 3_000, phase: 'planning' }, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Reading your plan');
  });

  it('falls back to "Working" for unknown phases', () => {
    const ctx = createMockContext();
    handleHeartbeat({ elapsedMs: 1_000, phase: 'mystery' }, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Working');
  });

  it('handles missing elapsedMs gracefully', () => {
    const ctx = createMockContext();
    handleHeartbeat({}, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Working');
  });
});

describe('handleStopped', () => {
  it('should clear generating state and add stop log', () => {
    const ctx = createMockContext();
    handleStopped({}, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(false);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('aborted');
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('');
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Build stopped by user');
  });

  it('logs backend-provided stop cause messaging', () => {
    const ctx = createMockContext();
    handleStopped({ cause: 'idle-timeout', message: 'No model or tool activity for 5 minutes.' }, ctx);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('aborted');
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'No model or tool activity for 5 minutes.');
  });

  it('preserves a previous completed preview when a follow-up is stopped', () => {
    const ctx = createMockContext();

    handleStopped({
      cause: 'user-cancelled',
      message: 'Build stopped by user.',
      preservePreview: true,
    }, ctx);

    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(true);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('aborted');
    expect(ctx.setPreviewErrors).toHaveBeenCalledWith([]);
    expect(ctx.setShowPreviewErrors).toHaveBeenCalledWith(false);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalled();
  });

  it('retains and refreshes a preview when the terminal stop payload marks it ready', () => {
    const ctx = createMockContext();

    handleStopped({
      cause: 'user-cancelled',
      previewState: { status: 'ready', retainedLastGood: true },
    }, ctx);

    expect(ctx.setWsPreviewOverride).toHaveBeenCalledWith({
      status: 'ready',
      retainedLastGood: true,
    });
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(true);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalled();
  });
});

describe('handleCompleteOrDone', () => {
  it('keeps an incomplete attempt distinct from its available preview', () => {
    const ctx = createMockContext();
    handleCompleteOrDone({ projectId: 'p1', buildIncomplete: true, previewState: { status: 'ready' } }, ctx);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('incomplete');
    expect(ctx.setBuildOutcome).not.toHaveBeenCalledWith('success');
    expect(ctx.setWsPreviewOverride).toHaveBeenCalledWith({ status: 'ready' });
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
  });

  it('should handle chatOnly path (no build)', () => {
    const ctx = createMockContext();
    handleCompleteOrDone({ chatOnly: true }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setBuildCompleted).not.toHaveBeenCalled();
    expect(ctx.currentResponse.current).toBe('');
  });

  it('should handle build path', () => {
    const ctx = createMockContext();
    handleCompleteOrDone({ projectId: 'p1' }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(true);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalled();
    expect(ctx.refreshCommits).toHaveBeenCalled();
  });

  it('should add Done log entry', () => {
    const ctx = createMockContext();
    handleCompleteOrDone({}, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Done');
  });

  it('keeps QA failure copy honest about a retained preview', () => {
    const ctx = createMockContext();
    handleCompleteOrDone({ projectId: 'p1', qaFailed: true }, ctx);
    expect(ctx.setBuildOutcome).toHaveBeenCalledWith('qa-failed');
    expect(ctx.addLog).toHaveBeenCalledWith(
      'error',
      'Build needs attention — showing the last working preview when available',
    );
  });
});

describe('handleSteeringQueue', () => {
  it('mirrors a server snapshot into setSteeringQueue', () => {
    const ctx = createMockContext();
    const items = [
      { id: 'steer-1', kind: 'user-steer', text: 'continue', at: 1 },
      { id: 'steer-2', kind: 'user-steer', text: 'use postgres', at: 2 },
    ];
    handleSteeringQueue({ items }, ctx);
    expect(ctx.setSteeringQueue).toHaveBeenCalledWith(items);
  });

  it('drops malformed entries and caps at 5', () => {
    const ctx = createMockContext();
    const items = [
      { id: 'a', kind: 'user-steer', text: '1', at: 1 },
      { id: 'b', kind: 'user-steer', text: '2', at: 2 },
      { /* missing id */ kind: 'user-steer', text: 'bad', at: 3 },
      { id: 'c', kind: 'user-steer', text: '3', at: 4 },
      { id: 'd', kind: 'user-steer', text: '4', at: 5 },
      { id: 'e', kind: 'user-steer', text: '5', at: 6 },
      { id: 'f', kind: 'user-steer', text: '6', at: 7 },
    ];
    handleSteeringQueue({ items }, ctx);
    const arg = (ctx.setSteeringQueue as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(arg).toHaveLength(5);
    expect(arg.map((it: { id: string }) => it.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('handles missing items array as empty', () => {
    const ctx = createMockContext();
    handleSteeringQueue({}, ctx);
    expect(ctx.setSteeringQueue).toHaveBeenCalledWith([]);
  });
});

describe('handleSteeringRejected', () => {
  it('surfaces a queue-full notification', async () => {
    const { notifications } = await import('@mantine/notifications');
    (notifications.show as ReturnType<typeof vi.fn>).mockClear();
    const ctx = createMockContext();
    handleSteeringRejected({ reason: 'queue-full', cap: 5 }, ctx);
    expect(notifications.show).toHaveBeenCalledTimes(1);
    const call = (notifications.show as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(call.message).toContain('5');
    expect(call.color).toBe('yellow');
  });

  it('surfaces a not-running notification', async () => {
    const { notifications } = await import('@mantine/notifications');
    (notifications.show as ReturnType<typeof vi.fn>).mockClear();
    const ctx = createMockContext();
    handleSteeringRejected({ reason: 'not-running' }, ctx);
    const call = (notifications.show as ReturnType<typeof vi.fn>).mock.calls[0]![0];
    expect(call.message).toContain('regular message');
  });
});

describe('handleCompletion chat-only replies', () => {
  function applyAll(ctx: ReturnType<typeof createMockContext>) {
    const calls = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls;
    return calls.reduce(
      (messages, [update]) => (typeof update === 'function' ? update(messages) : update),
      [] as Array<{ role: string; content: string }>,
    );
  }

  it('shows a second chat reply that arrives right after the first', () => {
    resetCompletionDedup();
    const ctx = createMockContext();
    handleCompletion({ chatOnly: true, summary: 'Hi! What should we build?' }, ctx);
    handleCompletion({ chatOnly: true, summary: 'Sure!' }, ctx);
    expect(applyAll(ctx).map((m) => m.content)).toEqual(['Hi! What should we build?', 'Sure!']);
  });

  it('shows identical chat replies to separate turns', () => {
    resetCompletionDedup();
    const ctx = createMockContext();
    handleCompletion({ chatOnly: true, summary: 'Sure!' }, ctx);
    handleCompletion({ chatOnly: true, summary: 'Sure!' }, ctx);
    expect(applyAll(ctx)).toHaveLength(2);
  });

  it('does not let a chat reply swallow the next build completion', () => {
    resetCompletionDedup();
    const ctx = createMockContext();
    handleCompletion({ chatOnly: true, summary: 'On it.' }, ctx);
    handleCompletion({ projectId: 'p1', summary: 'Built your app' }, ctx);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(true);
  });

  it('still drops a build completion re-delivered by a stale socket', () => {
    resetCompletionDedup();
    const ctx = createMockContext();
    handleCompletion({ projectId: 'p1', summary: 'Built your app' }, ctx);
    handleCompletion({ projectId: 'p1', summary: 'Built your app' }, ctx);
    expect((ctx.setBuildCompleted as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(1);
  });
});

describe('static preview first content', () => {
  it('lifts the first-build overlay without touching the build state', () => {
    const ctx = createMockContext();
    handlePreviewContentStarted({ projectId: 'p', filePath: 'src/pages/home.js', sinceBuildStartMs: 206_000 }, ctx);
    expect(ctx.setPreviewContentStarted).toHaveBeenCalledWith(true);
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Your app is starting to appear in the preview after 3m 26s');
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
    expect(ctx.setBuildCompleted).not.toHaveBeenCalled();
    expect(ctx.setPreviewReadyEarly).not.toHaveBeenCalled();
    expect(ctx.setPreviewRefreshKey).not.toHaveBeenCalled();
  });

  it('is cleared when a build starts and when one ends', () => {
    const started = createMockContext();
    handleFollowUpBuildStarted({ title: 'Making changes...' }, started);
    expect(started.setPreviewContentStarted).toHaveBeenCalledWith(false);

    const done = createMockContext();
    handleCompleteOrDone({ projectId: 'p', fileCount: 3 }, done);
    expect(done.setPreviewContentStarted).toHaveBeenCalledWith(false);
  });
});

describe('ready-early protocol', () => {
  it('unblocks the preview when the backend announces the app servable, without marking the build active', () => {
    const ctx = createMockContext();
    const previewState = { status: 'ready', proxyMode: false, entry: 'dist/index.html' };
    handlePreviewReadyEarly({ projectId: 'p', previewState, isFollowUp: false, sinceBuildStartMs: 95_000 }, ctx);
    expect(ctx.setPreviewReadyEarly).toHaveBeenCalledWith(true);
    expect(ctx.setWsPreviewOverride).toHaveBeenCalledWith(previewState);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalled();
    expect(ctx.setActiveTab).toHaveBeenCalledWith('preview');
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Your app is ready after 1m 35s — still polishing');
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
    expect(ctx.setBuildCompleted).not.toHaveBeenCalled();
  });

  it('shows quality pass steps as the polishing status and logs the outcome', () => {
    const ctx = createMockContext();
    handleQualityPass({ projectId: 'p', phase: 'started', readyEarly: true }, ctx);
    handleQualityPass({ projectId: 'p', phase: 'step', step: 'checks', message: 'Checking your app in a real browser…' }, ctx);
    handleQualityPass({ projectId: 'p', phase: 'finished', result: 'patched', patched: true, repairAttempts: 1, notes: null }, ctx);
    expect(ctx.setQualityPass).toHaveBeenNthCalledWith(1, { phase: 'started' });
    expect(ctx.setQualityPass).toHaveBeenNthCalledWith(2, { phase: 'step', step: 'checks', message: 'Checking your app in a real browser…' });
    expect(ctx.setQualityPass).toHaveBeenNthCalledWith(3, { phase: 'finished', result: 'patched', patched: true, repairAttempts: 1 });
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Checking your app in a real browser…');
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Checks passed after 1 fix');
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
  });

  it('keeps post-done background steps out of the build surface', () => {
    const ctx = createMockContext();
    handleQualityPass({ phase: 'step', step: 'images', background: true, message: 'Generating 2 images…' }, ctx);
    expect(ctx.setQualityPass).not.toHaveBeenCalled();
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Generating 2 images…');
    handleQualityPass({ phase: 'bogus' }, ctx);
    expect(ctx.setQualityPass).not.toHaveBeenCalled();
  });

  it('names every quality pass outcome', () => {
    expect(qualityPassFinishedLine({ result: 'clean' })).toBe('Checks passed');
    expect(qualityPassFinishedLine({ result: 'patched', repairAttempts: 2 })).toBe('Checks passed after 2 fixes');
    expect(qualityPassFinishedLine({ result: 'notes' })).toBe('Checks passed with notes');
    expect(qualityPassFinishedLine({ result: 'rolled-back' })).toBe('Checks failed — changes rolled back');
    expect(qualityPassFinishedLine({ result: 'failed' })).toBe('Checks could not be completed');
  });

  it('is cleared by every terminal event and by a new follow-up', () => {
    const ctx = createMockContext();
    resetCompletionDedup();
    handleCompleteOrDone({ projectId: 'p1' }, ctx);
    expect(ctx.setPreviewReadyEarly).toHaveBeenCalledWith(false);
    expect(ctx.setQualityPass).toHaveBeenCalledWith(null);

    const stopped = createMockContext();
    handleStopped({ cause: 'user-cancelled' }, stopped);
    expect(stopped.setPreviewReadyEarly).toHaveBeenCalledWith(false);

    const followUp = createMockContext();
    handleFollowUpBuildStarted({ title: 'Changing the header' }, followUp);
    expect(followUp.setPreviewReadyEarly).toHaveBeenCalledWith(false);
    expect(followUp.setQualityPass).toHaveBeenCalledWith(null);
  });
});

describe('work that lands after done', () => {
  it('swaps the summarizer sentence into the completion card in place', () => {
    const ctx = createMockContext();
    handleCompletionSummary({ projectId: 'p', summary: 'Built a ceramics shop with a cart.' }, ctx);
    type Msg = { id: string; role: string; content: string; timestamp: string };
    const setter = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Msg[]) => Msg[];
    const prev = [
      { id: 'user-1', role: 'user', content: 'a ceramics shop', timestamp: 't' },
      { id: 'completion-1', role: 'assistant', content: 'Project built successfully with 6 file(s)', timestamp: 't' },
    ];
    const next = setter(prev);
    expect(next[1]!.content).toBe('Built a ceramics shop with a cart.');
    expect(next[0]).toBe(prev[0]);
    expect(setter(next)).toBe(next);
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
  });

  it('ignores an empty summary', () => {
    const ctx = createMockContext();
    handleCompletionSummary({ summary: '   ' }, ctx);
    expect(ctx.setMessages).not.toHaveBeenCalled();
  });

  it('does not save another reply when completion and its summary replay after restore', () => {
    resetCompletionDedup();
    let messages = [
      { id: 'user', role: 'user', content: 'Add lists', timestamp: 't' },
      { id: 'stored-1', role: 'assistant', content: 'Updated 6 file(s)', timestamp: 't' },
      { id: 'stored-2', role: 'assistant', content: 'Named lists are ready.', timestamp: 't' },
    ];
    const ctx = createMockContext({ setMessages: vi.fn(update => { messages = typeof update === 'function' ? update(messages) : update; }) });
    handleCompletion({ projectId: 'p', summary: 'Updated 6 file(s)', replayed: true, replayCursor: 123 }, ctx);
    handleCompletionSummary({ projectId: 'p', summary: 'Named lists are ready.', replayed: true }, ctx);
    expect(messages.map(m => m.content)).toEqual(['Add lists', 'Named lists are ready.']);
  });

  it('reloads the preview and history when images or a review patch land', () => {
    const ctx = createMockContext();
    handlePreviewReload({ projectId: 'p', reason: 'images', files: ['public/images/hero.webp'] }, ctx);
    expect(ctx.setPreviewRefreshKey).toHaveBeenCalled();
    expect(ctx.refreshCommits).toHaveBeenCalled();
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Added 1 generated image — preview refreshed');
    handlePreviewReload({ projectId: 'p', reason: 'review-patch', files: ['src/App.tsx', 'src/x.ts'] }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('info', 'Applied review fixes — preview refreshed');
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
    expect(ctx.setBuildOutcome).not.toHaveBeenCalled();
  });

  it('reports a degraded preview without touching the build outcome', () => {
    const ctx = createMockContext();
    handlePreviewDegraded({ projectId: 'p', stage: 'smoke', reason: 'empty-body', hint: 'Preview compiled but page broken: empty-body' }, ctx);
    expect(ctx.addLog).toHaveBeenCalledWith('error', 'Preview compiled but page broken: empty-body');
    expect(ctx.setBuildOutcome).not.toHaveBeenCalled();
    expect(ctx.setIsGenerating).not.toHaveBeenCalled();
  });
});
