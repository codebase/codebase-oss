// @vitest-environment jsdom
/**
 * Tests for the workspace -> shell build pointer.
 *
 * The point of this hook is that the rest of the app can keep showing the
 * build after you navigate away from the workspace, so the cases that matter
 * are the status mapping (a failed build must not keep claiming "running") and
 * the guard against publishing a pointer with no project.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useActiveBuildSync } from './useActiveBuildSync';
import { useActiveBuildStore } from '@/lib/stores/activeBuildStore';

// Typed as the hook's own parameter object so `projectUuid`/`sessionId` keep
// their nullable types; inferring from the literals below would widen them to
// `string` and reject the null cases these tests exist to cover.
const base: Parameters<typeof useActiveBuildSync>[0] = {
  projectUuid: 'proj-1',
  sessionId: 'sess-1',
  isGenerating: false,
  buildCompleted: false,
  buildOutcome: null,
  step: '',
};

function sync(overrides: Partial<typeof base> = {}) {
  return renderHook(() => useActiveBuildSync({ ...base, ...overrides }));
}

describe('useActiveBuildSync', () => {
  beforeEach(() => {
    useActiveBuildStore.setState({ activeBuild: null });
    localStorage.clear();
  });

  it('publishes the project the workspace is in', () => {
    sync({ isGenerating: true, step: 'Writing files' });
    const active = useActiveBuildStore.getState().activeBuild;
    expect(active?.projectUuid).toBe('proj-1');
    expect(active?.sessionId).toBe('sess-1');
    expect(active?.status).toBe('running');
    expect(active?.step).toBe('Writing files');
  });

  it('does not publish a pointer when there is no project', () => {
    sync({ projectUuid: null });
    expect(useActiveBuildStore.getState().activeBuild).toBeNull();
  });

  it.each([
    ['success', true, 'completed'],
    ['failed', false, 'failed'],
    ['qa-failed', false, 'failed'],
    ['rolled-back', false, 'failed'],
    ['aborted', false, 'stopped'],
  ] as const)('maps outcome %s to %s', (outcome, completed, expected) => {
    sync({ isGenerating: false, buildCompleted: completed, buildOutcome: outcome });
    expect(useActiveBuildStore.getState().activeBuild?.status).toBe(expected);
  });

  it('stops claiming "running" once generation ends', () => {
    const { rerender } = renderHook(
      (props: Parameters<typeof useActiveBuildSync>[0]) => useActiveBuildSync(props),
      { initialProps: { ...base, isGenerating: true, step: 'Installing' } },
    );
    expect(useActiveBuildStore.getState().activeBuild?.status).toBe('running');

    rerender({ ...base, isGenerating: false, buildCompleted: true, buildOutcome: 'success' });
    const active = useActiveBuildStore.getState().activeBuild;
    expect(active?.status).toBe('completed');
    // A stale step would leave the chip narrating a finished build.
    expect(active?.step).toBe('');
  });

  it('replaces rather than merges when the project changes', () => {
    const { rerender } = renderHook(
      (props: Parameters<typeof useActiveBuildSync>[0]) => useActiveBuildSync(props),
      { initialProps: { ...base, isGenerating: true, step: 'Installing' } },
    );
    rerender({ ...base, projectUuid: 'proj-2', sessionId: null, isGenerating: false });

    const active = useActiveBuildStore.getState().activeBuild;
    expect(active?.projectUuid).toBe('proj-2');
    // proj-1's session must not leak onto proj-2.
    expect(active?.sessionId).toBeNull();
    expect(active?.step).toBe('');
  });
});
