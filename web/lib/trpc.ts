/**
 * tRPC React client — provides type-safe API calls to the backend.
 *
 * Usage in components:
 *   const { data } = trpc.models.list.useQuery({ all: true });
 *   const mutation = trpc.sessions.save.useMutation();
 */
import { createTRPCReact } from '@trpc/react-query';
import { httpBatchLink } from '@trpc/client';
// eslint-disable-next-line import/no-restricted-paths -- type-only import for tRPC inference, no runtime dependency
import type { AppRouter } from '../backend/dist/trpc/routers/index.js';
import { getBackendAuthToken, readAnonUserId } from './backendAuth';
import { getBackendHttpBase } from './backend';

export const trpc = createTRPCReact<AppRouter>();

export function getTRPCClient() {
  return trpc.createClient({
    links: [
      httpBatchLink({
        url: `${getBackendHttpBase()}/trpc`,
        async headers() {
          const token = await getBackendAuthToken();
          if (token) return { Authorization: `Bearer ${token}` };
          // No JWT — fall back to the anon id the workspace already
          // assigned. The backend's tRPC context only accepts this
          // header when it matches anon_<uuid> shape AND no JWT is
          // present, so authed callers can't be impersonated.
          const anonId = readAnonUserId();
          return anonId ? { 'x-user-id': anonId } : {};
        },
      }),
    ],
  });
}

export type { AppRouter };
