"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "wagmi";

import { GameCanvas, type GameDefinition } from "@/components/game/GameCanvas";
import { APP_ID, useBestScore, useLeaderboard, useSubmitScore } from "@/lib/onchain";
import { activeChain, explorerTxUrl } from "@/lib/web3/config";
import { ConnectWallet } from "../ConnectWallet";
import { Leaderboard } from "./Leaderboard";
import { loadLocalScores, recordLocalScore, type LocalScore } from "./localScores";
import { createRunner, H, W, type Phase, type Runner } from "./runner";

// Product name shown in the header. Replace with your own brand.
const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || "Base Dash";

/**
 * The Game recipe starter: a complete, playable endless runner with a start
 * screen, a HUD, a result screen and a leaderboard. The game itself is in
 * runner.ts; this component owns the screens and the onchain save.
 *
 * Scores always work without a wallet (this device). Connecting unlocks
 * "save best onchain" through `useSubmitScore`, which only submits a new
 * personal best; while the base-kit is not deployed on the active network
 * the hook reports why and the button is replaced by that sentence.
 */
export function GameApp() {
  const [phase, setPhase] = useState<Phase>("ready");
  const [score, setScore] = useState(0);
  const [lastRun, setLastRun] = useState<{ score: number; isNewBest: boolean } | null>(null);
  const [local, setLocal] = useState<LocalScore[]>([]);
  const [showBoard, setShowBoard] = useState(false);
  const runnerRef = useRef<Runner | null>(null);

  useEffect(() => { setLocal(loadLocalScores()); }, []);
  const best = local[0]?.score ?? 0;

  // The definition closes over refs and setters, so it is created once.
  const game = useMemo<GameDefinition>(() => ({
    W,
    H,
    input: { splitTouch: false },
    create(engine, input) {
      const runner = createRunner(engine, input, {
        onScore: (next) => setScore(next),
        onPhase: (next, finalScore) => {
          setPhase(next);
          if (next === "over") {
            const result = recordLocalScore(finalScore);
            setLocal(result.scores);
            setLastRun({ score: finalScore, isNewBest: result.isNewBest });
          }
          if (next === "playing") setLastRun(null);
        },
      });
      runnerRef.current = runner;
      return runner;
    },
  }), []);

  const start = useCallback(() => runnerRef.current?.start(), []);

  // Onchain.
  const { address, isConnected } = useAccount();
  const submit = useSubmitScore(APP_ID);
  const onchainBest = useBestScore(APP_ID, address);
  const board = useLeaderboard(APP_ID, { limit: 25 });
  const canSave = submit.available && isConnected && best > 0 && best > (onchainBest.best ?? -1);
  const saveLabel = submit.isPending ? "Confirm in your wallet" : submit.isConfirming ? "Saving on Base…" : `Save best (${best}) onchain`;
  useEffect(() => {
    if (submit.isConfirmed) {
      void onchainBest.refetch();
      void board.refetch();
    }
    // Refetch once per confirmation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [submit.isConfirmed]);

  return (
    <div className="game-shell" data-phase={phase} data-testid="game-shell">
      <header className="game-top">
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

      <main className="game-main">
        <div className="game-stage">
          <GameCanvas game={game} className="game-canvas" ariaLabel={`${APP_NAME}: tap or press space to jump`} />

          <div className="game-hud" aria-live="off">
            <div>
              <span className="game-hud-label">Score</span>
              <span className="game-hud-value" data-testid="game-score">{score}</span>
            </div>
            <div className="right">
              <span className="game-hud-label">Best</span>
              <span className="game-hud-value" data-testid="game-best">{Math.max(best, score)}</span>
            </div>
          </div>

          {phase === "ready" && (
            <div className="game-overlay" data-testid="game-start-screen">
              <p className="eyebrow">Built on Base</p>
              <h1>{APP_NAME}</h1>
              <p className="game-copy">Jump the blocks, grab the blue tiles, outrun the speed. One button.</p>
              <button type="button" className="action game-cta" onClick={start} data-testid="game-start">
                Start
              </button>
              <button type="button" className="ghost game-ghost" onClick={() => setShowBoard((v) => !v)}>
                {showBoard ? "Hide leaderboard" : "Leaderboard"}
              </button>
            </div>
          )}

          {phase === "over" && lastRun && (
            <div className="game-overlay" data-testid="game-result">
              <p className="eyebrow">{lastRun.isNewBest ? "New personal best" : "Run over"}</p>
              <h1 className="game-final">{lastRun.score}</h1>
              <p className="game-copy">Best on this device: {best}</p>
              <button type="button" className="action game-cta" onClick={start} data-testid="game-again">
                Play again
              </button>

              <div className="game-save" aria-live="polite">
                {!submit.available ? (
                  <p className="game-note" data-testid="onchain-unavailable">
                    {submit.reason} Scores stay on this device for now.
                  </p>
                ) : !isConnected ? (
                  <ConnectWallet className="ghost game-ghost" label="Connect to save your best onchain" />
                ) : submit.isConfirmed && submit.hash ? (
                  <p className="game-note ok">
                    Saved on {activeChain.name}.{" "}
                    <a href={explorerTxUrl(submit.hash)} target="_blank" rel="noreferrer">View on BaseScan ↗</a>
                  </p>
                ) : canSave ? (
                  <button
                    type="button"
                    className="ghost game-ghost"
                    disabled={submit.isPending || submit.isConfirming}
                    onClick={() => submit.submit(best).catch(() => { /* surfaced through submit.error */ })}
                    data-testid="game-save-onchain"
                  >
                    {saveLabel}
                  </button>
                ) : (
                  <p className="game-note">
                    {onchainBest.best !== null && onchainBest.best >= best
                      ? `Your onchain best is ${onchainBest.best}. Beat it to save again.`
                      : "Finish a run to save a best onchain."}
                  </p>
                )}
                {submit.error && (
                  <p className="game-note err">
                    {submit.error.message.includes("User rejected")
                      ? "You rejected the request in your wallet."
                      : submit.error.message.includes("ScoreNotHigher")
                        ? "That score does not beat your onchain best."
                        : "That did not go through. Check your balance and try again."}
                  </p>
                )}
              </div>

              <button type="button" className="ghost game-ghost" onClick={() => setShowBoard((v) => !v)}>
                {showBoard ? "Hide leaderboard" : "Leaderboard"}
              </button>
            </div>
          )}
        </div>
      </main>

      {showBoard && phase !== "playing" && (
        <Leaderboard
          local={local}
          onchain={{ available: board.available, reason: board.reason, entries: board.entries, isLoading: board.isLoading }}
          viewer={address}
        />
      )}
    </div>
  );
}
