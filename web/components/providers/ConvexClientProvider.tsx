'use client';

import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ConvexReactClient } from 'convex/react';
import { ConvexProviderWithAuth } from 'convex/react';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { routeNeedsConvex } from '@/lib/routing/convexRoutes';

type ConvexAvailability = {
  available: boolean;
  required: boolean;
};

const ConvexAvailabilityContext = createContext<ConvexAvailability>({
  available: false,
  required: false,
});

export function useConvexAvailability() {
  return useContext(ConvexAvailabilityContext);
}

const CONVEX_AUTH_MAX_RETRIES = 5;

/**
 * Backoff before retrying a token mint that came back empty while NextAuth
 * says the user is signed in (cookie not yet readable, backend blip). Null
 * once the retries are spent.
 */
export function convexAuthRetryDelayMs(attempt: number): number | null {
  if (attempt >= CONVEX_AUTH_MAX_RETRIES) return null;
  return Math.min(500 * 2 ** attempt, 8_000);
}

/**
 * Bridges the NextAuth session into Convex's auth contract (B0). Convex calls
 * `fetchAccessToken` whenever it needs a bearer token; we mint one at
 * /api/convex-token (RS256, sub = externalId) and cache it until shortly before
 * expiry. Logged-out users resolve to `null` — the client stays anonymous and
 * owner-scoped Convex functions fail closed.
 *
 * Auth is re-resolved whenever the NextAuth session status changes (sign-in,
 * sign-out, a session that finished loading after mount), with backoff when a
 * signed-in user's token mint fails.
 */
export function useConvexAuthFromNextAuth() {
  const { status } = useSession();
  const [isLoading, setIsLoading] = useState(true);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const tokenRef = useRef<{ token: string; expiresAt: number } | null>(null);

  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }): Promise<string | null> => {
      const cached = tokenRef.current;
      // Reuse the cached token until it's within 60s of expiry.
      if (!forceRefreshToken && cached && cached.expiresAt - Date.now() > 60_000) {
        return cached.token;
      }
      try {
        const res = await fetch('/api/convex-token', { cache: 'no-store' });
        if (!res.ok) {
          tokenRef.current = null;
          return null;
        }
        const data = (await res.json()) as { token: string | null; expiresAt: number };
        if (!data?.token) {
          tokenRef.current = null;
          return null;
        }
        tokenRef.current = { token: data.token, expiresAt: data.expiresAt };
        return data.token;
      } catch {
        tokenRef.current = null;
        return null;
      }
    },
    [],
  );

  useEffect(() => {
    if (status === 'loading') return;
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const resolveAuth = () => {
      void fetchAccessToken({ forceRefreshToken: true }).then((token) => {
        if (!active) return;
        if (!token && status === 'authenticated') {
          const delay = convexAuthRetryDelayMs(attempt);
          attempt += 1;
          if (delay !== null) {
            retryTimer = setTimeout(resolveAuth, delay);
            return;
          }
        }
        setIsAuthenticated(Boolean(token));
        setIsLoading(false);
      });
    };
    resolveAuth();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [fetchAccessToken, status]);

  return useMemo(
    () => ({ isLoading, isAuthenticated, fetchAccessToken }),
    [isLoading, isAuthenticated, fetchAccessToken],
  );
}

// One Convex client per tab. Recreating it on route changes leaked the old
// client's socket and subscriptions; a URL change closes the previous one.
let sharedConvexClient: { url: string; client: ConvexReactClient } | null = null;

export function getSharedConvexClient(url: string): ConvexReactClient {
  // Server renders get a throwaway client; a module singleton there would be
  // shared across requests.
  if (typeof window === 'undefined') return new ConvexReactClient(url);
  if (sharedConvexClient?.url === url) return sharedConvexClient.client;
  if (sharedConvexClient) void sharedConvexClient.client.close();
  sharedConvexClient = { url, client: new ConvexReactClient(url) };
  return sharedConvexClient.client;
}

/**
 * Convex client provider for the self-hosted Convex backend.
 * Reads the URL from NEXT_PUBLIC_CONVEX_URL and attaches the auth bridge so
 * `ctx.auth.getUserIdentity()` resolves to the signed-in user.
 */
export function ConvexClientProvider({ children }: { children: ReactNode }) {
  const convexUrl = process.env.NEXT_PUBLIC_CONVEX_URL;
  const pathname = usePathname();
  const needsConvex = routeNeedsConvex(pathname);
  const workspaceRoute = pathname === '/workspace' || pathname?.startsWith('/workspace/');

  const client = useMemo(() => {
    if (!convexUrl || !needsConvex) return null;
    return getSharedConvexClient(convexUrl);
  }, [convexUrl, needsConvex]);

  if (!client) {
    if (!needsConvex) return <>{children}</>;
    if (workspaceRoute) {
      return (
        <ConvexAvailabilityContext.Provider value={{ available: false, required: true }}>
          {children}
        </ConvexAvailabilityContext.Provider>
      );
    }
    throw new Error('NEXT_PUBLIC_CONVEX_URL is not configured. Convex-backed routes require ConvexClientProvider.');
  }

  return (
    <ConvexAvailabilityContext.Provider value={{ available: true, required: needsConvex }}>
      <ConvexProviderWithAuth client={client} useAuth={useConvexAuthFromNextAuth}>
        {children}
      </ConvexProviderWithAuth>
    </ConvexAvailabilityContext.Provider>
  );
}
