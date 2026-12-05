"use client";

import {
  useCallback,
  useEffect,
  useState,
  type CSSProperties,
  type ReactElement,
} from "react";

import { ConnectWallet } from "./ConnectWallet";
import { BaseBuilderGate } from "./BaseBuilderGate";
import { BASE_APPS, type BaseRecipeId } from "@/lib/baseApps";

function CoinIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M14.6 9.2A3 3 0 0 0 12 7.7c-1.6 0-2.9 1-2.9 2.3 0 2.9 5.9 1.5 5.9 4.4 0 1.4-1.4 2.4-3 2.4a3 3 0 0 1-2.7-1.6" />
      <path d="M12 6v1.7M12 16.3V18" />
    </svg>
  );
}

function GamepadIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="2" y="6" width="20" height="12" rx="6" />
      <path d="M6.5 11h3.5M8.25 9.25v3.5" />
      <circle cx="15.5" cy="13" r="0.9" fill="currentColor" stroke="none" />
      <circle cx="18" cy="10.5" r="0.9" fill="currentColor" stroke="none" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 9.4 9.4 0 0 1-4-.9L3 20l1.4-4.5a8.38 8.38 0 0 1-.9-4A8.5 8.5 0 0 1 12 3a8.38 8.38 0 0 1 9 8.5z" />
      <path d="M8.5 10.5h7M8.5 13.5h4" />
    </svg>
  );
}

function SparkleIcon() {
  return (
    <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9L12 3z" />
      <path d="M19 14l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8.8-2z" />
    </svg>
  );
}

const APP_ICONS: Record<BaseRecipeId, () => ReactElement> = {
  payments: CoinIcon,
  social: ChatIcon,
  game: GamepadIcon,
  mint: SparkleIcon,
};

const APPS = BASE_APPS.map((app) => ({
  ...app,
  Icon: APP_ICONS[app.recipe] ?? SparkleIcon,
}));

export default function BaseBuilder() {
  // Wallet auth is the codebase-session cookie (separate from NextAuth), so we
  // check it server-side via /api/auth/wallet/session rather than useSession.
  const [authStatus, setAuthStatus] = useState<"loading" | "authed" | "anon">("loading");
  useEffect(() => {
    let alive = true;
    fetch("/api/auth/wallet/session", { credentials: "include" })
      .then((r) => alive && setAuthStatus(r.ok ? "authed" : "anon"))
      .catch(() => alive && setAuthStatus("anon"));
    return () => {
      alive = false;
    };
  }, []);
  const [recipe, setRecipe] = useState<BaseRecipeId>(APPS[0]!.recipe);
  const [prompt, setPrompt] = useState("");

  const activeApp = APPS.find((a) => a.recipe === recipe) ?? APPS[0]!;

  // The build itself runs in the workspace — the shared engine and the
  // reload-safe charging-orb build view. This page is just the Base-flavored
  // entry: pick a recipe, describe it, then hand off to the workspace with the
  // one Base scaffold pinned and the recipe alongside it
  // (?base=1&scaffold=scaffold-base&recipe=…) and the prompt auto-started. No
  // parallel build/poll/preview UI to keep in sync with the workspace.
  const launch = useCallback(() => {
    const p = prompt.trim();
    if (!p) return;
    const params = new URLSearchParams({ base: "1", scaffold: activeApp.scaffold, recipe, prompt: p });
    window.location.href = `/workspace?${params.toString()}`;
  }, [prompt, recipe, activeApp.scaffold]);

  // Gate the builder behind wallet auth (same SIWE flow as the main site).
  if (authStatus === "loading") return <div className="bbg-root" />;
  if (authStatus === "anon") return <BaseBuilderGate />;

  return (
    <div className="bb-root">
      <header className="bb-topbar">
        <div className="bb-brand">
          {/* Codebase pixel wordmark — the C glyph tucked against "odebase",
              matching the marketing header (components/layout/MarketingHeader). */}
          <span style={{ display: "inline-flex", alignItems: "center" }}>
            <svg
              width="22"
              height="22"
              viewBox="7 6 6 7"
              shapeRendering="crispEdges"
              style={{ flexShrink: 0, marginRight: -3 }}
              aria-hidden="true"
            >
              <rect width="1" height="1" x="9" y="7" fill="var(--bb-text)" />
              <rect width="1" height="1" x="10" y="7" fill="var(--bb-text)" />
              <rect width="1" height="1" x="11" y="7" fill="var(--bb-text)" />
              <rect width="1" height="1" x="8" y="8" fill="var(--bb-text)" />
              <rect width="1" height="1" x="8" y="9" fill="var(--bb-text)" />
              <rect width="1" height="1" x="8" y="10" fill="var(--bb-text)" />
              <rect width="1" height="1" x="9" y="11" fill="var(--bb-text)" />
              <rect width="1" height="1" x="10" y="11" fill="var(--bb-text)" />
              <rect width="1" height="1" x="11" y="11" fill="var(--bb-text)" />
            </svg>
            <span
              style={{
                fontFamily: "var(--font-silkscreen), cursive",
                fontSize: 16,
                fontWeight: 400,
                color: "var(--bb-text)",
                lineHeight: 1,
                letterSpacing: -0.5,
              }}
            >
              odebase
            </span>
          </span>
        </div>
        <ConnectWallet />
      </header>

      <main className="bb-main">
        <div className="bb-hero">
          <h1>Build real apps on Base.</h1>
          <p>
            Describe what you want to make. Codebase generates the app, wires the
            wallet and onchain transactions, and gives you the source, preview,
            and publishing flow.
          </p>
        </div>

        <section className="bb-card">
          <div>
            <div className="bb-step-label">1 · What are you building?</div>
            <div className="bb-apps">
              {APPS.map((a) => (
                <button
                  key={a.recipe}
                  type="button"
                  className="bb-app"
                  data-on={a.recipe === recipe}
                  aria-pressed={a.recipe === recipe}
                  style={{ ["--bb-app-accent"]: a.accent } as CSSProperties}
                  onClick={() => setRecipe(a.recipe)}
                >
                  <span className="bb-app-icon">
                    <a.Icon />
                  </span>
                  <span className="bb-app-name">{a.label}</span>
                  <span className="bb-app-hint">{a.hint}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="bb-step-label" id="bb-describe-label">2 · Describe it</div>
            <textarea
              className="bb-textarea"
              aria-labelledby="bb-describe-label"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              autoComplete="off"
              data-lpignore="true"
              data-1p-ignore="true"
              data-form-type="other"
              data-bwignore="true"
              onKeyDown={(e) => {
                // ⌘/Ctrl+Enter launches — the expected shortcut in a prompt box.
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && prompt.trim()) {
                  e.preventDefault();
                  launch();
                }
              }}
              placeholder={`e.g. ${activeApp.examples[0]}`}
              rows={3}
            />
            <div className="bb-chips">
              {activeApp.examples.map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="bb-chip"
                  onClick={() => setPrompt(ex)}
                >
                  {ex}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            className="bb-build"
            disabled={!prompt.trim()}
            onClick={launch}
          >
            Build my Base app
          </button>
        </section>

        <div className="bb-foot">
          Every app is a standard web app on Base — preview it on Base Sepolia,
          export the source, publish it to your own codebase.guru address on
          Base mainnet, then list it on Base.dev.
        </div>
      </main>
    </div>
  );
}
