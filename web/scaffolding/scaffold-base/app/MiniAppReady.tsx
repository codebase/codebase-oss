"use client";

import { useEffect, useRef } from "react";
import { useAccount, useConnect } from "wagmi";
import { sdk } from "@farcaster/miniapp-sdk";

import { activeChain } from "@/lib/web3/config";
import { MINIAPP_CONNECTOR_ID } from "@/lib/web3/miniAppConnector";

/**
 * Makes the app a well-behaved Farcaster mini app when a host embeds it, and
 * does nothing otherwise. Inside a host it tells the host to hide its splash
 * screen (`sdk.actions.ready()`) once the first frame has painted, marks the
 * document so the UI can adapt (`html[data-miniapp]`), and connects the
 * host's wallet through the Farcaster connector so the user is signed in
 * without a connect dialog. In a plain browser tab or the Codebase preview
 * `isInMiniApp()` resolves false and nothing happens. Renders nothing.
 */
export function MiniAppReady() {
  const { connect, connectors } = useConnect();
  const { isConnected } = useAccount();
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let cancelled = false;

    (async () => {
      try {
        if (!(await sdk.isInMiniApp())) return;
        // Hide the host splash only after our first paint, so the user never
        // sees an empty frame between the splash and the app.
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (cancelled) return;
        await sdk.actions.ready();
        document.documentElement.dataset.miniapp = "true";

        const host = connectors.find((connector) => connector.id === MINIAPP_CONNECTOR_ID);
        if (host && !isConnected) connect({ connector: host, chainId: activeChain.id });
      } catch {
        // Not in a host, or a host without a wallet: a standard web app.
      }
    })();

    return () => {
      cancelled = true;
    };
    // Runs once on mount; connectors/isConnected are read at that moment only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
