"use client";

import { useState } from "react";
import { useAccount, useSendTransaction, useWaitForTransactionReceipt } from "wagmi";
import { stringToHex } from "viem";

import { activeChain, explorerTxUrl } from "@/lib/web3/config";
import { ConnectWallet } from "./ConnectWallet";

// Product name shown in the header. Replace with your own brand.
const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Base App";

function shorten(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/**
 * The connected-wallet starter. One header, one card, one example onchain
 * action: a value-0 self-transaction that stamps a short note in calldata.
 * Nothing moves but gas, so it is safe to try on Sepolia and shows every
 * state a real action needs (idle, confirm in wallet, sending, confirmed,
 * failed, BaseScan link). Build the requested app from here.
 */
export default function Home() {
  const { address, isConnected } = useAccount();
  const [note, setNote] = useState("gm");

  const { data: hash, sendTransaction, isPending, error, reset } = useSendTransaction();
  const { isLoading: isConfirming, isSuccess: isConfirmed } = useWaitForTransactionReceipt({ hash });
  const busy = isPending || isConfirming;

  function stamp() {
    if (!address || busy || !note.trim()) return;
    sendTransaction({ to: address, value: BigInt(0), data: stringToHex(`codebase-note:${note.trim()}`) });
  }

  const actionLabel = isPending ? "Confirm in your wallet" : isConfirming ? "Sending on Base…" : "Stamp it onchain";

  return (
    <div className="page">
      <div className="aurora" aria-hidden="true" />

      <header className="topbar">
        <a className="brand" href="/">
          <span className="brand-mark" aria-hidden="true" />
          <span className="brand-name">{APP_NAME}</span>
        </a>
        <div className="topbar-right">
          <span className="chip" title="Active network">
            <span className="chip-dot" aria-hidden="true" />
            {activeChain.name}
          </span>
          <ConnectWallet />
        </div>
      </header>

      <main className="main">
        <section className="hero">
          <p className="eyebrow">Built on Base</p>
          <h1>Your app, onchain.</h1>
          <p className="lede">
            A standard web app wired to Base. Connect a wallet, then every action your app
            needs is one signed transaction away. No keys are ever held here.
          </p>
        </section>

        <section className="card" aria-label="Wallet">
          <div className="card-head">
            <h2>Wallet</h2>
            {isConnected && address ? (
              <p className="card-meta">
                Connected as <span className="mono">{shorten(address)}</span>
              </p>
            ) : (
              <p className="card-meta">Not connected</p>
            )}
          </div>

          <label className="field">
            <span className="field-label">Note to stamp onchain</span>
            <span className="field-input">
              <input value={note} onChange={(e) => setNote(e.target.value.slice(0, 64))} placeholder="gm" />
            </span>
          </label>

          {!isConnected ? (
            <ConnectWallet className="action" label="Connect wallet" />
          ) : (
            <button type="button" className="action" disabled={busy || !note.trim()} onClick={stamp}>
              {busy ? <span className="spinner" aria-hidden="true" /> : null}
              {actionLabel}
            </button>
          )}

          <div className="status" aria-live="polite">
            {isConfirmed && hash ? (
              <div className="status-ok">
                <p className="status-title">Confirmed on {activeChain.name}.</p>
                <div className="status-row">
                  <a href={explorerTxUrl(hash)} target="_blank" rel="noreferrer" className="status-link">
                    View on BaseScan ↗
                  </a>
                  <button type="button" className="ghost" onClick={() => reset()}>
                    Stamp another
                  </button>
                </div>
              </div>
            ) : null}
            {error ? (
              <p className="status-err">
                {error.message.includes("User rejected")
                  ? "You rejected the request in your wallet."
                  : "That did not go through. Check your balance and try again."}
              </p>
            ) : null}
          </div>
        </section>
      </main>

      <footer className="foot">
        <span>
          Running on {activeChain.name}. Switch with <code>NEXT_PUBLIC_BASE_NETWORK</code>.
        </span>
        <span className="foot-built">Built on Base</span>
      </footer>
    </div>
  );
}
