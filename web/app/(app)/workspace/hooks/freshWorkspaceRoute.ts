/**
 * The bare /workspace route mints a random project id on the server and
 * marks the redirect with `new=1`. No project or session exists for that id
 * yet, so looking one up only produces a 404 (and a console error). The
 * workspace consumes the marker once, remembers the id for this page
 * lifetime (StrictMode and provider remounts re-run the lookup), and drops
 * the marker from the address bar so a copied or reloaded URL is a normal
 * project link again.
 */
export const NEW_WORKSPACE_PARAM = 'new';

const freshWorkspaceIds = new Set<string>();

/** Query string for the server redirect, with the fresh-workspace marker appended. */
export function withNewWorkspaceMarker(query: string): string {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  params.set(NEW_WORKSPACE_PARAM, '1');
  return `?${params.toString()}`;
}

/** True when `projectId` is a workspace the server minted for this page load. */
export function claimFreshWorkspace(projectId: string): boolean {
  if (freshWorkspaceIds.has(projectId)) return true;
  const params = new URLSearchParams(window.location.search);
  if (params.get(NEW_WORKSPACE_PARAM) !== '1') return false;
  freshWorkspaceIds.add(projectId);
  params.delete(NEW_WORKSPACE_PARAM);
  const qs = params.toString();
  // A null state lets Next.js sync useSearchParams without a navigation.
  window.history.replaceState(
    null,
    '',
    `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`,
  );
  return true;
}
