"use client";

import { useEffect, useState } from "react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { activeChain } from "@/lib/web3/config";
import { MINIAPP_CONNECTOR_ID } from "@/lib/web3/miniAppConnector";

function shorten(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/**
 * Custom connect button — the Base standard ships no wallet-kit component.
 * Handles all four connection states so the UI doesn't flash on load.
 * Lets the user choose Base Account or an injected browser wallet; inside a
 * Farcaster mini-app host (html[data-miniapp], set by app/MiniAppReady.tsx)
 * the host's own wallet is offered too.
 *
 * `className` lets a caller restyle the button (e.g. a full-width in-card CTA);
 * it defaults to the compact `.wallet-btn` pill used in the header.
 */
export function ConnectWallet({
  label = "Connect wallet",
  className,
}: {
  label?: string;
  className?: string;
}) {
  const { address, isConnected, isConnecting, isReconnecting } = useAccount();
  const { connect, connectors, isPending } = useConnect();
  const { disconnect } = useDisconnect();
  // Read after mount so server and client render the same markup.
  const [inMiniApp, setInMiniApp] = useState(false);
  useEffect(() => {
    setInMiniApp(document.documentElement.dataset.miniapp === "true");
  }, [isConnected]);

  const base = className || "wallet-btn";

  if (isConnecting || isReconnecting || isPending) {
    return (
      <button className={base} type="button" disabled>
        Connecting…
      </button>
    );
  }

  if (isConnected && address) {
    return (
      <button
        className={className || "wallet-btn wallet-btn--on"}
        type="button"
        onClick={() => disconnect()}
        title="Disconnect"
      >
        {shorten(address)}
      </button>
    );
  }

  const baseAccount = connectors.find((c) => c.id === "baseAccount");
  const browserWallet = connectors.find((c) => c.id === "injected");
  const hostWallet = inMiniApp ? connectors.find((c) => c.id === MINIAPP_CONNECTOR_ID) : undefined;

  function connectWith(connectorId: string) {
    const connector = connectors.find((candidate) => candidate.id === connectorId);
    if (connector) connect({ connector, chainId: activeChain.id });
  }

  return (
    <details className={`wallet-connect${className ? " wallet-connect--wide" : ""}`}>
      <summary className={base}>{label}</summary>
      <div className="wallet-options" role="group" aria-label="Choose a wallet">
        {hostWallet ? (
          <button type="button" onClick={() => connectWith(hostWallet.id)}>
            Farcaster wallet
          </button>
        ) : null}
        <button type="button" disabled={!baseAccount} onClick={() => baseAccount && connectWith(baseAccount.id)}>
          Base Account
        </button>
        <button type="button" disabled={!browserWallet} onClick={() => browserWallet && connectWith(browserWallet.id)}>
          Browser wallet
        </button>
      </div>
    </details>
  );
}
