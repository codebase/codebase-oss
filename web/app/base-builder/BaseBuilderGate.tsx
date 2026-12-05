"use client";

import { useState } from "react";
import Link from "next/link";
import { useAccount, useSignMessage } from "wagmi";
import { InviteCodeGate } from "@/components/auth/InviteCodeGate";
import { WalletConnectMenu } from "./WalletConnectMenu";

type InviteFailure = "invite_required" | "invite_invalid" | "invite_used";

const INVITE_FAILURES = new Set<InviteFailure>([
  "invite_required",
  "invite_invalid",
  "invite_used",
]);

// Phone-aspect mockups of Base apps (games + finance). Drift behind the CTA.
const SCREENS = [
  "game-reaction",
  "finance-tip",
  "game-arcade",
  "finance-fund",
  "game-flip",
  "finance-vault",
].map((s) => `/base-builder/screens/${s}.svg`);

// Three columns, each a different rotation through the deck, doubled so the
// CSS marquee loops seamlessly.
const COLUMNS = [
  [0, 3, 1, 4],
  [2, 5, 0, 3],
  [4, 1, 5, 2],
].map((idxs) => idxs.map((i) => SCREENS[i]));

function Wordmark() {
  return (
    <span style={{ display: "inline-flex", alignItems: "center" }}>
      <svg width="26" height="26" viewBox="7 6 6 7" shapeRendering="crispEdges" style={{ marginRight: -3 }} aria-hidden="true">
        {[
          [9, 7], [10, 7], [11, 7], [8, 8], [8, 9], [8, 10], [9, 11], [10, 11], [11, 11],
        ].map(([x, y], i) => (
          <rect key={i} width="1" height="1" x={x} y={y} fill="#F0F4FF" />
        ))}
      </svg>
      <span style={{ fontFamily: "var(--font-silkscreen), cursive", fontSize: 19, color: "#F0F4FF", letterSpacing: -0.5, lineHeight: 1 }}>
        odebase
      </span>
    </span>
  );
}

export function BaseBuilderGate() {
  const { address, isConnected } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [step, setStep] = useState<"idle" | "signing">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [inviteFailure, setInviteFailure] = useState<InviteFailure | null>(null);

  async function signInAndBuild() {
    if (!isConnected || !address) return;
    setErr(null);
    setNotice(null);
    setStep("signing");
    try {
      const nonceRes = await fetch("/api/auth/wallet/nonce", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address }),
      });
      if (!nonceRes.ok) throw new Error("Couldn't start sign-in. Try again.");
      const { message, nonce } = await nonceRes.json();
      const signature = await signMessageAsync({ message });
      const verifyRes = await fetch("/api/auth/wallet/verify", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ address, signature, nonce }),
      });
      if (!verifyRes.ok) {
        const { error } = await verifyRes.json().catch(() => ({}));
        if (verifyRes.status === 403 && INVITE_FAILURES.has(error)) {
          setInviteFailure(error);
          setStep("idle");
          return;
        }
        throw new Error(error || "Couldn't verify your signature.");
      }
      // Hard reload so the session cookie is picked up and the gate drops.
      window.location.href = "/base-builder?_auth=verified";
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Sign-in failed.");
      setStep("idle");
    }
  }

  return (
    <div className="bbg-root">
      {/* Drifting phone-screen backdrop */}
      <div className="bbg-backdrop" aria-hidden="true">
        {COLUMNS.map((col, ci) => (
          <div key={ci} className={`bbg-col ${ci % 2 ? "bbg-col--down" : "bbg-col--up"}`}>
            {[...col, ...col].map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} className="bbg-card" src={src} alt="" draggable={false} />
            ))}
          </div>
        ))}
      </div>
      <div className="bbg-scrim" aria-hidden="true" />

      {/* Foreground CTA */}
      <div className="bbg-center">
        <Wordmark />
        <h1 className="bbg-h1">
          Build real apps<br />on <span className="bbg-accent">Base.</span>
        </h1>
        <p className="bbg-sub">
          Describe what you want to make. Codebase generates the app, wires the
          wallet and onchain transactions, and gives you the source, preview,
          and publishing flow.
        </p>

        <div className="bbg-actions">
          {!isConnected ? (
            <WalletConnectMenu variant="gate" />
          ) : (
            <button
              className="bbg-btn bbg-btn--primary"
              onClick={signInAndBuild}
              disabled={step === "signing" || Boolean(inviteFailure)}
              type="button"
            >
              {step === "signing" ? "Check your wallet…" : inviteFailure ? "Enter invite below" : "Sign in & build"}
            </button>
          )}
          {isConnected && address && (
            <span className="bbg-addr">
              {address.slice(0, 6)}…{address.slice(-4)}
            </span>
          )}
        </div>

        {inviteFailure && (
          <div className="bbg-invite" data-testid="base-builder-invite-gate">
            <h2>Invite required</h2>
            <p>This wallet is new to Codebase. Enter your invite to keep building.</p>
            <InviteCodeGate
              compact
              onValidated={() => {
                setInviteFailure(null);
                setNotice("Invite accepted. Sign once more to finish.");
              }}
            />
            <Link href="/waitlist">Don&apos;t have an invite? Join the waitlist</Link>
          </div>
        )}

        {err && <p className="bbg-err">{err}</p>}
        {notice && <p className="bbg-notice">{notice}</p>}
        <p className="bbg-fine">Gas-free sign-in. You own the code.</p>
      </div>
    </div>
  );
}
