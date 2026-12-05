"use client";

import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider, type State } from "wagmi";

import { wagmiConfig } from "@/lib/web3/config";

// Wagmi + React Query only — the Base standard uses a custom connect button
// (see app/ConnectWallet.tsx), not a wallet-kit provider. cookieStorage + ssr
// in the config keep connection state stable across SSR/hydration.
export function Providers({
  children,
  initialState,
}: {
  children: ReactNode;
  initialState?: State;
}) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig} initialState={initialState}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </WagmiProvider>
  );
}
