'use client';

import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';

interface WorkspaceData {
  uuid: string;
  name: string;
  description?: string;
  visibility: 'private' | 'public';
  isOwner: boolean;
  expressProjectId?: string;
  expressSessionId?: string;
  lastModel?: string;
}

/**
 * Hook for loading a workspace by UUID via Convex reactive query.
 *
 * Falls back to a stub workspace if Convex is not available
 * (e.g. NEXT_PUBLIC_CONVEX_URL not set during local dev).
 */
export function useWorkspace(uuid: string | null, userId?: Id<'users'> | null) {
  // Query Convex — 'skip' sentinel prevents the query from running when no uuid
  const convexWorkspace = useQuery(
    api.workspaces.getByUuid,
    uuid ? { uuid, requestingUserId: userId ?? undefined } : 'skip'
  );

  // Convex returns undefined while loading, null if not found
  const loading = uuid !== null && convexWorkspace === undefined;

  // Map Convex document → WorkspaceData shape
  const workspace: WorkspaceData | null = convexWorkspace
    ? {
        uuid: convexWorkspace.uuid,
        name: convexWorkspace.name,
        description: convexWorkspace.description,
        visibility: convexWorkspace.visibility,
        isOwner: convexWorkspace.isOwner ?? false,
        expressProjectId: convexWorkspace.expressProjectId,
        expressSessionId: convexWorkspace.expressSessionId,
        lastModel: convexWorkspace.lastModel,
      }
    : uuid && !loading
      ? {
          // Fallback stub — workspace doesn't exist in Convex yet
          uuid,
          name: 'Untitled Workspace',
          visibility: 'private' as const,
          isOwner: true,
        }
      : null;

  return { workspace, loading, error: null as string | null };
}
