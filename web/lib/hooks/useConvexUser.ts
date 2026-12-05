'use client';

import { useQuery } from 'convex/react';
import { useSession } from 'next-auth/react';
import { useEffect } from 'react';
import { api } from '@/convex/_generated/api';
import type { Id } from '@/convex/_generated/dataModel';
import { getBackendHttpBase } from '@/lib/backend';
import { getBackendAuthToken } from '@/lib/backendAuth';

/**
 * Bridge hook: NextAuth session → Convex user record.
 *
 * On sign-in, calls getOrCreate to ensure a Convex user exists
 * for this NextAuth externalId. Returns the Convex user + userId
 * for use in all downstream Convex queries/mutations.
 *
 * Usage:
 *   const { convexUserId, user, isLoading } = useConvexUser();
 *   // pass convexUserId into other hooks that need it
 */
export function useConvexUser() {
  const { data: session, status } = useSession();

  const externalId = session?.user?.id ?? session?.user?.email ?? session?.user?.name ?? null;

  // Query the current user from Convex
  const user = useQuery(
    api.users.getByExternalId,
    externalId ? { externalId } : 'skip'
  );

  // Fallback path: if the server-side signIn callback could not upsert the
  // Convex row (e.g. Convex was briefly unreachable during login), create it
  // here once the query confirms the row is missing. users.getOrCreate is an
  // internalMutation, so we go through the authed backend route — the server
  // derives the externalId from the session, never trusting client input.
  //   user === undefined → query still loading, wait
  //   user !== null      → row exists, nothing to do
  //   user === null      → confirmed missing, create it
  useEffect(() => {
    if (status !== 'authenticated' || !externalId) return;
    if (user === undefined) return;
    if (user !== null) return;

    (async () => {
      const token = await getBackendAuthToken();
      await fetch(`${getBackendHttpBase()}/api/user/ensure`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          name: session?.user?.name ?? undefined,
          email: session?.user?.email ?? undefined,
          avatarUrl: session?.user?.image ?? undefined,
        }),
      });
    })().catch((err) => {
      console.error('[useConvexUser] Failed to sync user with Convex:', err);
    });
  }, [status, externalId, user, session?.user]);

  const convexUserId = user?._id ?? null;

  return {
    /** Convex user document ID — pass to all Convex functions needing userId */
    convexUserId: convexUserId as Id<'users'> | null,
    /** Full Convex user document */
    user: user ?? null,
    /** True while NextAuth or Convex user query is loading */
    isLoading: status === 'loading' || (status === 'authenticated' && user === undefined),
    /** True if user is authenticated via NextAuth */
    isAuthenticated: status === 'authenticated',
    /** NextAuth session */
    session,
  };
}
