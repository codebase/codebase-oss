'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { useEffect, useState } from 'react';

/**
 * The build the user is currently working on, shared across every route.
 *
 * The build itself runs server-side and keeps going regardless of what the
 * browser is doing. What used to be lost on navigation was the *pointer* to it:
 * the shell derived "current project" from `projects.listByUser({limit: 1})`,
 * i.e. whichever project was touched most recently, which is not necessarily
 * the one being built. Leaving the workspace therefore dropped the thread.
 *
 * This store holds identity + status only — deliberately not the build log,
 * file tree, or socket. Those stay in the workspace. Persisting a small pointer
 * is what makes "go to /projects and come back" work; hoisting the whole
 * session would mean holding an open websocket on every page.
 *
 * Display names are intentionally absent: the shell resolves them from Convex
 * by uuid so a rename can't leave a stale label in localStorage.
 */

export type BuildStatus = 'running' | 'completed' | 'failed' | 'stopped';

export interface ActiveBuild {
  /** Workspace/project uuid — the routable handle (`/workspace?project=<uuid>`). */
  projectUuid: string;
  /** Session to resume; null before the backend has assigned one. */
  sessionId: string | null;
  status: BuildStatus;
  /** Latest progress step, so the shell chip can show what it is doing. */
  step: string;
  updatedAt: number;
}

interface ActiveBuildState {
  activeBuild: ActiveBuild | null;
  /** Merge a partial update, stamping updatedAt. Ignores empty uuids. */
  setActiveBuild: (
    patch: Partial<ActiveBuild> & Pick<ActiveBuild, 'projectUuid'>,
  ) => void;
  clearActiveBuild: () => void;
}

export const useActiveBuildStore = create<ActiveBuildState>()(
  persist(
    (set) => ({
      activeBuild: null,
      setActiveBuild: (patch) =>
        set((state) => {
          if (!patch.projectUuid) return state;
          const previous =
            state.activeBuild?.projectUuid === patch.projectUuid
              ? state.activeBuild
              : null;
          return {
            activeBuild: {
              sessionId: null,
              status: 'running',
              step: '',
              ...previous,
              ...patch,
              updatedAt: Date.now(),
            },
          };
        }),
      clearActiveBuild: () => set({ activeBuild: null }),
    }),
    {
      name: 'codebase-active-build',
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

/**
 * True once the persisted state has been read back on the client.
 *
 * The server renders with the store's default (`activeBuild: null`), so reading
 * the persisted value during the first client render would produce different
 * markup and trip a hydration mismatch. Consumers gate on this and show the
 * pre-hydration state for one frame instead.
 */
export function useActiveBuildHydrated(): boolean {
  // Zustand does not attach the persist API when its storage factory is
  // unavailable during SSR. Always render the server-compatible default first,
  // then consult the browser-only persist API after mount.
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const persistApi = useActiveBuildStore.persist;
    if (!persistApi) {
      setHydrated(true);
      return;
    }
    const unsubFinish = persistApi.onFinishHydration(() =>
      setHydrated(true),
    );
    // Covers the case where hydration already completed before this effect ran.
    setHydrated(persistApi.hasHydrated());
    return unsubFinish;
  }, []);

  return hydrated;
}
