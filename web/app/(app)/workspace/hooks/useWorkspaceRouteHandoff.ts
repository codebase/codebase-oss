'use client';

import { useCallback, useState } from 'react';

/**
 * Moves a draft workspace URL (/workspace/<random>) onto the project the
 * backend just created for the SAME session, without a router navigation.
 *
 * The workspace provider lives inside the [id] route, so router.replace to
 * a new id remounts it: the socket closes with "effect cleanup", a new one
 * connects, and route hydration reconnects it again. Production lost a
 * build refusal in exactly that gap (incident 2026-09-27). The session
 * does not change here, so the live socket and build state are kept and
 * only the address bar and the project id the page reads move.
 *
 * Switching to a different session still uses a real navigation.
 */
export function useWorkspaceRouteHandoff(routeProjectUuid: string | null, basePath: string) {
  const [adopted, setAdopted] = useState<{ from: string | null; to: string } | null>(null);
  // A later real navigation changes the route id and retires the adoption.
  const urlProjectUuid = adopted && adopted.from === routeProjectUuid ? adopted.to : routeProjectUuid;

  const adoptWorkspaceRoute = useCallback((uuid: string) => {
    if (!uuid || uuid === urlProjectUuid) return;
    // Keep the handoff params (create/draft, base/scaffold/prompt).
    const search = window.location.search;
    // A null state lets Next.js sync usePathname/useSearchParams to the
    // new URL without treating it as a navigation.
    window.history.replaceState(null, '', `${basePath}/${encodeURIComponent(uuid)}${search}`);
    setAdopted({ from: routeProjectUuid, to: uuid });
  }, [basePath, routeProjectUuid, urlProjectUuid]);

  return { urlProjectUuid, adoptWorkspaceRoute };
}
