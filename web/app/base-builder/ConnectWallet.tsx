"use client";

import { useAccount, useDisconnect } from "wagmi";
import { WalletConnectMenu } from "./WalletConnectMenu";

function shorten(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/**
 * Wallet connect for the builder itself — the builder is a Base app too.
 * Uses the host web3 context (see the route layout's Web3Provider). Custom
 * button so it matches the builder's look and handles all connection states.
 */
export function ConnectWallet() {
  const { address, isConnected, isConnecting, isReconnecting } = useAccount();
  const { disconnect } = useDisconnect();

  if (isConnecting || isReconnecting) {
    return (
      <button className="bb-wallet" type="button" disabled>
        Connecting…
      </button>
    );
  }

  if (isConnected && address) {
    return (
      <button
        className="bb-wallet"
        type="button"
        onClick={() => disconnect()}
        title="Disconnect"
      >
        <span className="bb-wallet-dot" />
        {shorten(address)}
      </button>
    );
  }

  return <WalletConnectMenu variant="header" />;
}
