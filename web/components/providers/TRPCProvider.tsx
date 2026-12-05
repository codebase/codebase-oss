'use client';

import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, QueryCache, MutationCache } from '@tanstack/react-query';
import { trpc, getTRPCClient } from '@/lib/trpc';
import { isNetworkError, shouldRetryQuery } from './trpcQueryRetry';

interface TRPCProviderProps {
  children: ReactNode;
}

/**
 * Provides tRPC + React Query context.
 * Must wrap any component that uses trpc.*.useQuery() or useMutation().
 *
 * This creates its own QueryClient that is shared with tRPC.
 * It should be placed INSIDE Web3Provider (which has its own QueryClient for wagmi).
 */
export function TRPCProvider({ children }: TRPCProviderProps) {
  const [queryClient] = useState(() => {
    return new QueryClient({
      queryCache: new QueryCache({
        onError: (error) => {
          // Silence transient network errors (backend briefly unreachable)
          if (!isNetworkError(error)) {
            console.error('Query error:', error);
          }
        },
      }),
      mutationCache: new MutationCache({
        onError: (error) => {
          if (!isNetworkError(error)) {
            console.error('Mutation error:', error);
          }
        },
      }),
      defaultOptions: {
        queries: {
          staleTime: 30_000,
          retry: shouldRetryQuery,
          retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10_000),
        },
        mutations: {
          retry: false,
        },
      },
    });
  });
  const [trpcClient] = useState(() => getTRPCClient());

  return (
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        {children}
      </QueryClientProvider>
    </trpc.Provider>
  );
}
