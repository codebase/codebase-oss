'use client';

import { useRef, useEffect } from 'react';

/**
 * Auto-load a project session when the URL project resolves.
 *
 * Kept out of the page so the logic is independently testable.
 *
 * @param urlProjectUuid  - UUID from the /workspace/[id] route param (or null)
 * @param urlProject      - Convex project record (or null/undefined while loading)
 * @param currentSessionId - Currently loaded session ID
 * @param isGenerating    - Whether a build is in progress
 * @param handleLoadSession - Callback to load a session by ID
 */
export function useAutoLoadProject(
  urlProjectUuid: string | null,
  urlProject: { sessionId?: string } | null | undefined,
  currentSessionId: string,
  isGenerating: boolean,
  handleLoadSession: (sessionId: string) => Promise<void>,
): { urlLoadedRef: React.MutableRefObject<boolean> } {
  const urlLoadedRef = useRef(false);

  // Q-55: share-link joins arrive with ?sessionId=<shared> in the URL. The
  // guest must load that session, not whatever Convex has currently bound to
  // this workspace UUID — otherwise they get silently swapped off the share.
  // Captured once during render so useWebSocket's URL cleanup (which may run
  // before our reset effect) can't erase the signal.
  const shareJoinRef = useRef<boolean>(
    typeof window !== 'undefined'
      && !!new URLSearchParams(window.location.search).get('sessionId'),
  );
  const prevUuidRef = useRef<string | null>(urlProjectUuid);

  // Reset when the URL project changes so navigating between projects re-triggers the load.
  // Skip on initial mount — we must preserve shareJoinRef's render-phase snapshot.
  useEffect(() => {
    if (prevUuidRef.current === urlProjectUuid) return;
    urlLoadedRef.current = false;
    shareJoinRef.current = typeof window !== 'undefined'
      && !!new URLSearchParams(window.location.search).get('sessionId');
    prevUuidRef.current = urlProjectUuid;
  }, [urlProjectUuid]);

  useEffect(() => {
    if (!urlProject || urlLoadedRef.current) return;
    // Share-link join: the URL sessionId is the source of truth, skip the
    // Convex-project-session swap for the lifetime of this mount.
    if (shareJoinRef.current) {
      urlLoadedRef.current = true;
      return;
    }
    // If the session for this project is already loaded, skip
    if (currentSessionId === urlProject.sessionId) {
      urlLoadedRef.current = true;
      return;
    }
    if (urlProject.sessionId && !isGenerating) {
      urlLoadedRef.current = true;
      handleLoadSession(urlProject.sessionId);
    }
  }, [urlProject, currentSessionId, isGenerating, handleLoadSession]);

  return { urlLoadedRef };
}
