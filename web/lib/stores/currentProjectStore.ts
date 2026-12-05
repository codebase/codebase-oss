'use client';

import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { useEffect, useState } from 'react';

/**
 * The shell's resolved "current project", cached for routes that have no Convex.
 *
 * AppLayout resolves this from Convex — the persisted active-build pointer,
 * falling back to most-recently-touched — and every `(shell)` route renders it
 * in the sidebar. Marketing routes deliberately never mount a Convex client:
 * `/` and `/downloads` are Lighthouse-gated public pages (perf >= 0.9, TBT <= 200)
 * and a websocket on the landing page spends that budget for a sidebar chip.
 * With no name to render they dropped the section entirely, so the same sidebar
 * showed a different set of sections depending on which route group you were on.
 *
 * So the shell writes what it resolved here and the marketing sidebar reads it
 * back. Convex still owns the value wherever it is mounted, and refreshes this
 * cache on every shell visit — a rename can only lag if it happens elsewhere and
 * you then land directly on a marketing route, and it heals on the next shell
 * navigation. The chip navigates by uuid, so a lagging label never opens the
 * wrong project.
 *
 * This is why the name lives here and not in `activeBuildStore`, which stays
 * identity-only: that pointer is written by the workspace during a build and has
 * no resolved name to offer.
 */

export const STORAGE_KEY = 'codebase-current-project';

export interface CurrentProjectSnapshot {
  /** Convex project id — presence of this is what renders the section. */
  projectId: string;
  /** Display label; null when the project has no name/slug/prompt to show. */
  name: string | null;
  /** Routable handle for `/workspace/<uuid>`. */
  uuid: string | null;
}

interface CurrentProjectState {
  currentProject: CurrentProjectSnapshot | null;
  setCurrentProject: (snapshot: CurrentProjectSnapshot | null) => void;
}

function isSameSnapshot(
  a: CurrentProjectSnapshot | null,
  b: CurrentProjectSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.projectId === b.projectId && a.name === b.name && a.uuid === b.uuid;
}

export const useCurrentProjectStore = create<CurrentProjectState>()(
  persist(
    (set) => ({
      currentProject: null,
      // Identity-stable on re-resolve: AppLayout writes this from an effect that
      // re-runs on every Convex tick, and a fresh object each time would loop
      // the subscribed sidebar.
      setCurrentProject: (snapshot) =>
        set((state) =>
          isSameSnapshot(state.currentProject, snapshot)
            ? state
            : { currentProject: snapshot },
        ),
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
    },
  ),
);

/**
 * True once the persisted state has been read back on the client. The server
 * renders the default (`null`), so consumers must not read the stored value
 * during the first client render or they trip a hydration mismatch.
 */
export function useCurrentProjectHydrated(): boolean {
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    const persistApi = useCurrentProjectStore.persist;
    if (!persistApi) {
      setHydrated(true);
      return;
    }
    const unsubFinish = persistApi.onFinishHydration(() => setHydrated(true));
    // Covers hydration that completed before this effect ran.
    setHydrated(persistApi.hasHydrated());
    return unsubFinish;
  }, []);

  return hydrated;
}

/** The cached snapshot, or null until the persisted state has been read back. */
export function useCachedCurrentProject(): CurrentProjectSnapshot | null {
  const hydrated = useCurrentProjectHydrated();
  const snapshot = useCurrentProjectStore((state) => state.currentProject);
  return hydrated ? snapshot : null;
}
