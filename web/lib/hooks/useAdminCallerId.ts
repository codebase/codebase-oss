'use client';

import { useConvexAuth } from 'convex/react';
import { useSession } from 'next-auth/react';
import { DEV_BYPASS_EXTERNAL_ID, isDevSettingsBypassEnabled } from '@/lib/devSettingsBypass';

/**
 * The externalId every admin surface passes to Convex (and gates its `useQuery`
 * on — an empty string means "skip, we have no caller yet").
 *
 * A real session always wins. With no session and the dev bypass enabled we
 * return the synthetic dev operator instead, which is exactly the subject
 * /api/convex-token mints a token for — so role-gated functions return data
 * rather than "admin: forbidden".
 *
 * Either way the id stays empty until Convex reports an attached token. The
 * JWT bridge resolves a round-trip after first paint, and an admin query that
 * beats it runs anonymously and throws UnauthenticatedError straight into the
 * error boundary.
 */
export function useAdminCallerId(): string {
  const { data: session } = useSession();
  const { isAuthenticated } = useConvexAuth();
  if (!isAuthenticated) return '';
  const sessionId = session?.user?.id || session?.user?.email || '';
  if (sessionId) return sessionId;
  return isDevSettingsBypassEnabled() ? DEV_BYPASS_EXTERNAL_ID : '';
}
