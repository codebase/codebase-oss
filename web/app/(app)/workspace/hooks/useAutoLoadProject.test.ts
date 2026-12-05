// @vitest-environment jsdom
/**
 * Tests for useAutoLoadProject hook
 *
 * Verifies the core bug fix: when navigating between projects via
 * /workspace/[id], the hook must re-trigger handleLoadSession for
 * each new project UUID instead of staying locked to the first one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useAutoLoadProject } from './useAutoLoadProject';

describe('useAutoLoadProject', () => {
  let handleLoadSession: (sessionId: string) => Promise<void>;

  beforeEach(() => {
    handleLoadSession = vi.fn<(sessionId: string) => Promise<void>>().mockResolvedValue(undefined);
  });

  // ─── Basic loading ──────────────────────────────────────────────────

  it('does nothing when urlProject is null (query still loading)', () => {
    renderHook(() =>
      useAutoLoadProject('uuid-A', null, '', false, handleLoadSession),
    );
    expect(handleLoadSession).not.toHaveBeenCalled();
  });

  it('does nothing when urlProjectUuid is null (no project in URL)', () => {
    // When urlProjectUuid is null, the Convex query is skipped so urlProject is also null
    renderHook(() =>
      useAutoLoadProject(null, null, '', false, handleLoadSession),
    );
    expect(handleLoadSession).not.toHaveBeenCalled();
  });

  it('loads session when urlProject has a sessionId', () => {
    renderHook(() =>
      useAutoLoadProject(
        'uuid-A',
        { sessionId: 'sess-A' },
        '',
        false,
        handleLoadSession,
      ),
    );
    expect(handleLoadSession).toHaveBeenCalledWith('sess-A');
  });

  it('skips loading when session is already loaded (currentSessionId matches)', () => {
    renderHook(() =>
      useAutoLoadProject(
        'uuid-A',
        { sessionId: 'sess-A' },
        'sess-A', // already loaded
        false,
        handleLoadSession,
      ),
    );
    expect(handleLoadSession).not.toHaveBeenCalled();
  });

  it('does not load when isGenerating is true', () => {
    renderHook(() =>
      useAutoLoadProject(
        'uuid-A',
        { sessionId: 'sess-A' },
        '',
        true, // build in progress
        handleLoadSession,
      ),
    );
    expect(handleLoadSession).not.toHaveBeenCalled();
  });

  it('does not load when urlProject has no sessionId', () => {
    renderHook(() =>
      useAutoLoadProject(
        'uuid-A',
        { sessionId: undefined },
        '',
        false,
        handleLoadSession,
      ),
    );
    expect(handleLoadSession).not.toHaveBeenCalled();
  });

  // ─── Only loads once per project (guard ref) ────────────────────────

  it('only calls handleLoadSession once for the same project', () => {
    const { rerender } = renderHook(
      ({ urlProjectUuid, urlProject, currentSessionId, isGenerating }) =>
        useAutoLoadProject(
          urlProjectUuid,
          urlProject,
          currentSessionId,
          isGenerating,
          handleLoadSession,
        ),
      {
        initialProps: {
          urlProjectUuid: 'uuid-A',
          urlProject: { sessionId: 'sess-A' } as { sessionId: string },
          currentSessionId: '',
          isGenerating: false,
        },
      },
    );

    expect(handleLoadSession).toHaveBeenCalledTimes(1);

    // Re-render with the same props — should NOT call again
    rerender({
      urlProjectUuid: 'uuid-A',
      urlProject: { sessionId: 'sess-A' },
      currentSessionId: '',
      isGenerating: false,
    });

    expect(handleLoadSession).toHaveBeenCalledTimes(1);
  });

  // ─── THE BUG FIX: navigating between projects ──────────────────────

  it('re-loads when urlProjectUuid changes to a different project', () => {
    const { rerender } = renderHook(
      ({ urlProjectUuid, urlProject, currentSessionId, isGenerating }) =>
        useAutoLoadProject(
          urlProjectUuid,
          urlProject,
          currentSessionId,
          isGenerating,
          handleLoadSession,
        ),
      {
        initialProps: {
          urlProjectUuid: 'uuid-A' as string | null,
          urlProject: { sessionId: 'sess-A' } as { sessionId?: string } | null,
          currentSessionId: '',
          isGenerating: false,
        },
      },
    );

    expect(handleLoadSession).toHaveBeenCalledTimes(1);
    expect(handleLoadSession).toHaveBeenCalledWith('sess-A');

    // Navigate to project B — urlProjectUuid changes, urlProject arrives
    rerender({
      urlProjectUuid: 'uuid-B',
      urlProject: { sessionId: 'sess-B' },
      currentSessionId: 'sess-A',
      isGenerating: false,
    });

    expect(handleLoadSession).toHaveBeenCalledTimes(2);
    expect(handleLoadSession).toHaveBeenCalledWith('sess-B');
  });

  it('re-loads when navigating through 3+ projects sequentially', () => {
    const { rerender } = renderHook(
      ({ urlProjectUuid, urlProject, currentSessionId }) =>
        useAutoLoadProject(
          urlProjectUuid,
          urlProject,
          currentSessionId,
          false,
          handleLoadSession,
        ),
      {
        initialProps: {
          urlProjectUuid: 'uuid-1' as string | null,
          urlProject: { sessionId: 'sess-1' } as { sessionId?: string } | null,
          currentSessionId: '',
        },
      },
    );

    expect(handleLoadSession).toHaveBeenCalledWith('sess-1');

    // Project 2
    rerender({
      urlProjectUuid: 'uuid-2',
      urlProject: { sessionId: 'sess-2' },
      currentSessionId: 'sess-1',
    });
    expect(handleLoadSession).toHaveBeenCalledWith('sess-2');

    // Project 3
    rerender({
      urlProjectUuid: 'uuid-3',
      urlProject: { sessionId: 'sess-3' },
      currentSessionId: 'sess-2',
    });
    expect(handleLoadSession).toHaveBeenCalledWith('sess-3');

    expect(handleLoadSession).toHaveBeenCalledTimes(3);
  });

  it('handles navigating back to a previously loaded project', () => {
    const { rerender } = renderHook(
      ({ urlProjectUuid, urlProject, currentSessionId }) =>
        useAutoLoadProject(
          urlProjectUuid,
          urlProject,
          currentSessionId,
          false,
          handleLoadSession,
        ),
      {
        initialProps: {
          urlProjectUuid: 'uuid-A' as string | null,
          urlProject: { sessionId: 'sess-A' } as { sessionId?: string } | null,
          currentSessionId: '',
        },
      },
    );

    // Load A
    expect(handleLoadSession).toHaveBeenCalledWith('sess-A');

    // Navigate to B
    rerender({
      urlProjectUuid: 'uuid-B',
      urlProject: { sessionId: 'sess-B' },
      currentSessionId: 'sess-A',
    });
    expect(handleLoadSession).toHaveBeenCalledWith('sess-B');

    // Navigate back to A
    rerender({
      urlProjectUuid: 'uuid-A',
      urlProject: { sessionId: 'sess-A' },
      currentSessionId: 'sess-B',
    });
    expect(handleLoadSession).toHaveBeenCalledTimes(3);
    expect(handleLoadSession).toHaveBeenLastCalledWith('sess-A');
  });

  // ─── Edge cases ─────────────────────────────────────────────────────

  it('loads once urlProject arrives after initial null (async query)', () => {
    const { rerender } = renderHook(
      ({ urlProject }) =>
        useAutoLoadProject('uuid-A', urlProject, '', false, handleLoadSession),
      {
        initialProps: {
          urlProject: null as { sessionId?: string } | null,
        },
      },
    );

    // urlProject not yet loaded
    expect(handleLoadSession).not.toHaveBeenCalled();

    // Query resolves
    rerender({ urlProject: { sessionId: 'sess-A' } });
    expect(handleLoadSession).toHaveBeenCalledWith('sess-A');
  });

  it('loads when isGenerating becomes false after urlProject is ready', () => {
    const { rerender } = renderHook(
      ({ isGenerating }) =>
        useAutoLoadProject(
          'uuid-A',
          { sessionId: 'sess-A' },
          '',
          isGenerating,
          handleLoadSession,
        ),
      {
        initialProps: { isGenerating: true },
      },
    );

    // Blocked by isGenerating
    expect(handleLoadSession).not.toHaveBeenCalled();

    // Build finishes
    rerender({ isGenerating: false });
    expect(handleLoadSession).toHaveBeenCalledWith('sess-A');
  });

  it('exposes urlLoadedRef for external inspection', () => {
    const { result } = renderHook(() =>
      useAutoLoadProject(
        'uuid-A',
        { sessionId: 'sess-A' },
        '',
        false,
        handleLoadSession,
      ),
    );

    expect(result.current.urlLoadedRef.current).toBe(true);
  });
});
