"use client";

import { useState } from "react";
import type { Address } from "viem";

import type { LeaderboardEntry } from "@/lib/onchain";
import type { LocalScore } from "./localScores";

function shorten(addr: string) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function when(unixMs: number) {
  const d = new Date(unixMs);
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export interface LeaderboardProps {
  local: LocalScore[];
  onchain: {
    available: boolean;
    reason: string | null;
    entries: LeaderboardEntry[];
    isLoading: boolean;
  };
  /** Connected wallet, to highlight its row on the onchain tab. */
  viewer?: Address;
}

/**
 * Two tabs: scores on this device (always there) and the shared onchain
 * table from `useLeaderboard`. While the kit is not deployed on the active
 * network the onchain tab says so, instead of showing sample rows.
 */
export function Leaderboard({ local, onchain, viewer }: LeaderboardProps) {
  const [tab, setTab] = useState<"local" | "onchain">("local");

  return (
    <section className="game-board" aria-label="Leaderboard" data-testid="leaderboard">
      <div className="game-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === "local"} className={tab === "local" ? "on" : ""} onClick={() => setTab("local")}>
          This device
        </button>
        <button type="button" role="tab" aria-selected={tab === "onchain"} className={tab === "onchain" ? "on" : ""} onClick={() => setTab("onchain")}>
          Onchain
        </button>
      </div>

      {tab === "local" ? (
        local.length === 0 ? (
          <p className="game-board-empty">No runs yet. Your best ten land here.</p>
        ) : (
          <ol className="game-rows">
            {local.map((entry, i) => (
              <li key={`${entry.at}-${i}`} className="game-row">
                <span className="game-rank">{i + 1}</span>
                <span className="game-who">{i === 0 ? "Personal best" : "Run"}</span>
                <span className="game-when">{when(entry.at)}</span>
                <span className="game-pts">{entry.score}</span>
              </li>
            ))}
          </ol>
        )
      ) : !onchain.available ? (
        <p className="game-board-empty" data-testid="leaderboard-unavailable">{onchain.reason}</p>
      ) : onchain.isLoading ? (
        <p className="game-board-empty">Reading scores from Base…</p>
      ) : onchain.entries.length === 0 ? (
        <p className="game-board-empty">No onchain scores yet. Save a best to open the table.</p>
      ) : (
        <ol className="game-rows">
          {onchain.entries.map((entry, i) => (
            <li key={entry.player} className={`game-row${viewer && entry.player.toLowerCase() === viewer.toLowerCase() ? " me" : ""}`}>
              <span className="game-rank">{i + 1}</span>
              <span className="game-who mono">{shorten(entry.player)}</span>
              <span className="game-when">{when(entry.at * 1000)}</span>
              <span className="game-pts">{entry.score}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
