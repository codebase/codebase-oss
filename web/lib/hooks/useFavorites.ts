'use client';

import { useQuery, useConvexAuth } from 'convex/react';
import { useCallback } from 'react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import {
  addFavorite as addFavoriteRequest,
  removeFavorite as removeFavoriteRequest,
} from '@/lib/favoritesClient';

interface Favorite {
  id: string;
  targetType: 'workspace' | 'chat' | 'project';
  targetId: string;
  label: string;
  createdAt: number;
}

/**
 * Hook for managing favorites via Convex.
 *
 * When userId is null (not authenticated or Convex unavailable),
 * all operations are no-ops and favorites returns empty.
 */
export function useFavorites(userId?: Id<'users'> | null) {
  // Reactive query — auto-updates when favorites change in any tab/device.
  // Also waits on Convex auth: the query throws UnauthenticatedError if it runs
  // before the Convex token lands, which a caller's session state can't predict.
  const { isAuthenticated: convexAuthed } = useConvexAuth();
  const convexFavorites = useQuery(
    api.favorites.list,
    convexAuthed && userId ? { userId } : 'skip'
  );


  // Map Convex documents to Favorite interface
  const favorites: Favorite[] = (convexFavorites ?? []).map((f) => ({
    id: f._id,
    targetType: f.targetType,
    targetId: f.targetId,
    label: f.label,
    createdAt: f.createdAt,
  }));

  const addFavorite = useCallback(
    (item: Omit<Favorite, 'id' | 'createdAt'>) => {
      if (!userId) return;
      addFavoriteRequest({
        userId,
        targetType: item.targetType,
        targetId: item.targetId,
        label: item.label,
      }).catch((err) => {
        console.error('[useFavorites] Failed to add favorite:', err);
      });
    },
    [userId]
  );

  const removeFavorite = useCallback(
    (targetId: string) => {
      if (!userId) return;
      removeFavoriteRequest({ userId, targetId }).catch((err) => {
        console.error('[useFavorites] Failed to remove favorite:', err);
      });
    },
    [userId]
  );

  const isFavorited = useCallback(
    (targetId: string) => {
      return favorites.some((f) => f.targetId === targetId);
    },
    [favorites]
  );

  return { favorites, addFavorite, removeFavorite, isFavorited };
}
