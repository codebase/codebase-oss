"use client";

import { useState } from "react";
import { IconChevronDown, IconDeviceDesktop, IconWallet } from "@tabler/icons-react";
import { useConnect } from "wagmi";
import { base } from "wagmi/chains";

const CONNECT_TIMEOUT_MS = 12_000;

type WalletConnectMenuProps = {
  variant: "gate" | "header";
};

function connectionMessage(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (/rejected|denied|cancelled|canceled/i.test(message)) {
    return "Wallet connection was cancelled. Try again when you are ready.";
  }
  if (/timed out/i.test(message)) {
    return "The wallet prompt did not open. Allow pop-ups, or try Browser wallet.";
  }
  return message || "Could not connect your wallet. Try another option.";
}

export function WalletConnectMenu({ variant }: WalletConnectMenuProps) {
  const { connectAsync, connectors, isPending, reset } = useConnect();
  const [open, setOpen] = useState(false);
  const [isAttempting, setIsAttempting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasBrowserWallet =
    typeof window !== "undefined" && Boolean((window as Window & { ethereum?: unknown }).ethereum);

  const options = [
    {
      id: "baseAccount",
      label: "Base Account",
      detail: "Email, passkey, or Base wallet",
      icon: IconWallet,
      enabled: true,
    },
    {
      id: "injected",
      label: "Browser wallet",
      detail: hasBrowserWallet ? "MetaMask, Rabby, or Ledger" : "Install MetaMask or Rabby first",
      icon: IconDeviceDesktop,
      enabled: hasBrowserWallet,
    },
  ].filter((option) => connectors.some((connector) => connector.id === option.id));

  async function connectWallet(connectorId: string) {
    const connector = connectors.find((candidate) => candidate.id === connectorId);
    if (!connector) return;

    setOpen(false);
    setError(null);
    setIsAttempting(true);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        connectAsync({ connector, chainId: base.id }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new Error("Wallet connection timed out.")), CONNECT_TIMEOUT_MS);
        }),
      ]);
    } catch (connectError) {
      reset();
      setError(connectionMessage(connectError));
    } finally {
      if (timeout) clearTimeout(timeout);
      setIsAttempting(false);
    }
  }

  const pending = isPending || isAttempting;
  const buttonClass = variant === "gate" ? "bbg-btn bbg-btn--primary" : "bb-wallet";
  const buttonLabel = variant === "gate" ? "Connect wallet to build" : "Connect wallet";

  return (
    <div
      className={`bb-wallet-connect bb-wallet-connect--${variant}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        className={buttonClass}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={pending || options.length === 0}
        onClick={() => setOpen((current) => !current)}
      >
        {pending ? "Connecting..." : buttonLabel}
        {!pending && <IconChevronDown size={15} aria-hidden="true" />}
      </button>

      {open && (
        <div className="bb-wallet-menu" role="menu" aria-label="Choose a wallet">
          {options.map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.id}
                type="button"
                role="menuitem"
                disabled={!option.enabled}
                onClick={() => connectWallet(option.id)}
              >
                <Icon size={18} aria-hidden="true" />
                <span>
                  <strong>{option.label}</strong>
                  <small>{option.detail}</small>
                </span>
              </button>
            );
          })}
        </div>
      )}

      {error && <p className="bb-wallet-error" role="alert">{error}</p>}
    </div>
  );
}
