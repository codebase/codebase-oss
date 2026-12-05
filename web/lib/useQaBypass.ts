'use client';

import { useMemo } from 'react';
import { useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { isDevSettingsBypassEnabled } from '@/lib/devSettingsBypass';

export type QaBypassState = {
  /** True when this session is authenticated via a QA token / cookie. */
  isQaBypassSession: boolean;
  /** True when the local dev bypass flag is set (dev-only). */
  isDevBypassSession: boolean;
  /** Either of the above — auth-gated UI should treat this as signed-in. */
  isBypassSession: boolean;
  /** Derived QA tester id (lowercase) or null. */
  qaUserId: string | null;
  /** Synthetic externalId for bypass sessions: "qa-<id>" or "dev-bypass". */
  bypassExternalId: string | null;
};

/**
 * Detect a QA-token bypass session. QA testers don't have real accounts —
 * middleware persists validation via the `codebase-qa-user` cookie once a
 * valid `?token=` lands, so internal navigation keeps the bypass even
 * after the URL strips the token. Auth-gated pages should honor this
 * bypass (or surface a QA-only continue button on sensitive surfaces).
 *
 * The `QA_TOKEN` secret itself stays server-side (httpOnly).
 */
export function useQaBypass(): QaBypassState {
  const { status } = useSession();
  const searchParams = useSearchParams();
  const urlToken = searchParams?.get('token') ?? null;

  const qaUserId = useMemo<string | null>(() => {
    if (typeof document === 'undefined') return null;
    const match = document.cookie.match(/(?:^|;\s*)codebase-qa-user=([^;]+)/);
    if (match) return decodeURIComponent(match[1]!);
    if (!urlToken) return null;
    const parts = urlToken.split('-');
    return parts.length >= 2 ? parts[parts.length - 1]!.toLowerCase() : null;
  }, [urlToken]);

  const isQaBypassSession = !!qaUserId && status === 'unauthenticated';
  const isDevBypassSession =
    isDevSettingsBypassEnabled() && status === 'unauthenticated';
  const isBypassSession = isQaBypassSession || isDevBypassSession;

  const bypassExternalId = isQaBypassSession
    ? `qa-${qaUserId}`
    : isDevBypassSession
      ? 'dev-bypass'
      : null;

  return { isQaBypassSession, isDevBypassSession, isBypassSession, qaUserId, bypassExternalId };
}
