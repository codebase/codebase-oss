// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  STORAGE_KEY,
  useCachedCurrentProject,
  useCurrentProjectStore,
} from './currentProjectStore';

function readPersisted() {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw).state.currentProject : null;
}

describe('currentProjectStore', () => {
  beforeEach(() => {
    localStorage.clear();
    act(() => useCurrentProjectStore.getState().setCurrentProject(null));
  });

  it('persists the shell-resolved project so Convex-free routes can render it', () => {
    act(() =>
      useCurrentProjectStore.getState().setCurrentProject({
        projectId: 'proj_1',
        name: 'habit-coach-that-turns',
        uuid: 'uuid-1',
      }),
    );

    expect(readPersisted()).toEqual({
      projectId: 'proj_1',
      name: 'habit-coach-that-turns',
      uuid: 'uuid-1',
    });
  });

  it('clears the snapshot when the shell resolves to no project', () => {
    act(() =>
      useCurrentProjectStore
        .getState()
        .setCurrentProject({ projectId: 'proj_1', name: 'a', uuid: 'uuid-1' }),
    );
    act(() => useCurrentProjectStore.getState().setCurrentProject(null));

    expect(readPersisted()).toBeNull();
  });

  it('keeps object identity when the shell re-resolves the same project', () => {
    const snapshot = { projectId: 'proj_1', name: 'a', uuid: 'uuid-1' };
    act(() => useCurrentProjectStore.getState().setCurrentProject(snapshot));
    const first = useCurrentProjectStore.getState().currentProject;

    // AppLayout re-runs its effect on every Convex tick; an unguarded write
    // would hand the sidebar a new object each time and re-render it forever.
    act(() => useCurrentProjectStore.getState().setCurrentProject({ ...snapshot }));

    expect(useCurrentProjectStore.getState().currentProject).toBe(first);
  });

  it('exposes the persisted snapshot to consumers once hydrated', () => {
    act(() =>
      useCurrentProjectStore
        .getState()
        .setCurrentProject({ projectId: 'proj_1', name: 'habit-coach', uuid: 'uuid-1' }),
    );

    const { result } = renderHook(() => useCachedCurrentProject());

    expect(result.current).toEqual({
      projectId: 'proj_1',
      name: 'habit-coach',
      uuid: 'uuid-1',
    });
  });
});
