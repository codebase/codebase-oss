/**
 * Favorites writes — authed backend routes (code-9frh Phase 1).
 *
 * Reads stay on the reactive Convex useQuery; these writes land in the
 * same Convex table server-side, so subscriptions still update live.
 * The userId travels in the body but the backend only honors it when
 * the session/JWT/QA token proves it (anonymous ids pass as-is).
 */
import { backendFetch, getBackendHttpBase } from './backend';

async function favoritesRequest(path: string, init: RequestInit): Promise<void> {
  const res = await backendFetch(`${getBackendHttpBase()}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
}

export function addFavorite(input: {
  userId: string;
  targetType: 'workspace' | 'chat' | 'project';
  targetId: string;
  label: string;
}): Promise<void> {
  return favoritesRequest('/favorites', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function removeFavorite(input: { userId: string; targetId: string }): Promise<void> {
  return favoritesRequest(`/favorites/${encodeURIComponent(input.targetId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ userId: input.userId }),
  });
}
