'use client';

import { useQuery, useMutation } from 'convex/react';
import { useCallback } from 'react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

interface RecentChat {
  id: string;
  workspaceUuid: string;
  chatId: string;
  title: string;
  lastMessage?: string;
  updatedAt: number;
}

/**
 * Hook for tracking recent chat sessions via Convex.
 *
 * When userId is null, all operations are no-ops and returns empty.
 * Convex reactivity = instant multi-tab sync without polling.
 */
export function useRecentChats(userId?: Id<'users'> | null) {
  // Reactive query — auto-updates across tabs/devices
  const convexChats = useQuery(
    api.recentChats.list,
    userId ? { userId, limit: 15 } : 'skip'
  );

  const upsertMutation = useMutation(api.recentChats.upsert);
  const removeMutation = useMutation(api.recentChats.remove);

  // Map Convex documents to RecentChat interface
  const recentChats: RecentChat[] = (convexChats ?? []).map((c) => ({
    id: c._id,
    workspaceUuid: c.workspaceUuid,
    chatId: c.chatId,
    title: c.title,
    lastMessage: c.lastMessage,
    updatedAt: c.updatedAt,
  }));

  const upsertChat = useCallback(
    (chat: Omit<RecentChat, 'id' | 'updatedAt'>) => {
      if (!userId) return;
      upsertMutation({
        userId,
        workspaceUuid: chat.workspaceUuid,
        chatId: chat.chatId,
        title: chat.title,
        lastMessage: chat.lastMessage,
      }).catch((err) => {
        console.error('[useRecentChats] Failed to upsert chat:', err);
      });
    },
    [userId, upsertMutation]
  );

  const removeChat = useCallback(
    (chatId: string) => {
      if (!userId) return;
      removeMutation({ userId, chatId }).catch((err) => {
        console.error('[useRecentChats] Failed to remove chat:', err);
      });
    },
    [userId, removeMutation]
  );

  return { recentChats, upsertChat, removeChat };
}
