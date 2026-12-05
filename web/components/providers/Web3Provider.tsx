'use client';

import '@rainbow-me/rainbowkit/styles.css';

import { useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, type State } from 'wagmi';
import { base } from 'wagmi/chains';
import {
  RainbowKitProvider,
  darkTheme,
} from '@rainbow-me/rainbowkit';

import { web3Config } from '@/lib/web3/config';

type CoinbaseProvider = {
  isCoinbaseWallet?: boolean;
  providers?: CoinbaseProvider[];
  selectedAddress?: string;
  request?: (args: { method: string }) => Promise<unknown>;
};

interface Web3ProviderProps {
  children: ReactNode;
  initialState?: State;
}

export function Web3Provider({ children, initialState }: Web3ProviderProps) {
  const [queryClient] = useState(() => new QueryClient());
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const ethereum = (window as typeof window & { ethereum?: CoinbaseProvider }).ethereum;
    if (!ethereum) {
      return;
    }

    const injectedProviders = Array.isArray(ethereum.providers)
      ? (ethereum.providers as CoinbaseProvider[])
      : [ethereum];
    const coinbaseProvider = injectedProviders.find((provider) => provider?.isCoinbaseWallet);

    if (coinbaseProvider && coinbaseProvider.selectedAddress) {
      coinbaseProvider.request?.({ method: 'eth_accounts' }).catch(() => {
        // Ignore errors during auto-reconnect attempts
      });
    }
  }, []);

  // Always render WagmiProvider so hooks like useAccount() work during SSR/hydration.
  // Only defer RainbowKitProvider (which calls localStorage internally).
  return (
    <WagmiProvider config={web3Config} initialState={initialState} reconnectOnMount={mounted}>
      <QueryClientProvider client={queryClient}>
        {mounted ? (
          <RainbowKitProvider
            showRecentTransactions={false}
            initialChain={base}
            theme={darkTheme({
              accentColor: '#b45309',
              accentColorForeground: 'white',
              borderRadius: 'medium',
            })}
          >
            {children}
          </RainbowKitProvider>
        ) : (
          children
        )}
      </QueryClientProvider>
    </WagmiProvider>
  );
}
