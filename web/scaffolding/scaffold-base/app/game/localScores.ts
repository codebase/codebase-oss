/**
 * Scores on this device. localStorage can throw in sandboxed iframes and
 * private windows, so every access is guarded and the game simply does not
 * persist when storage is unavailable. The onchain leaderboard lives in
 * lib/onchain; this is the local one every player has, wallet or not.
 */
export interface LocalScore {
  score: number;
  /** Unix ms. */
  at: number;
}

const KEY = "base-dash.scores";
const KEEP = 10;

export function loadLocalScores(): LocalScore[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry): entry is LocalScore => typeof entry === "object" && entry !== null
        && Number.isFinite((entry as LocalScore).score) && Number.isFinite((entry as LocalScore).at))
      .sort((a, b) => b.score - a.score || a.at - b.at)
      .slice(0, KEEP);
  } catch {
    return [];
  }
}

export function localBest(): number {
  return loadLocalScores()[0]?.score ?? 0;
}

/** Record a finished run. Returns the new table and whether it is a new personal best. */
export function recordLocalScore(score: number, at = Date.now()): { scores: LocalScore[]; isNewBest: boolean } {
  const previous = loadLocalScores();
  const isNewBest = score > (previous[0]?.score ?? 0);
  const scores = [...previous, { score, at }].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, KEEP);
  try {
    localStorage.setItem(KEY, JSON.stringify(scores));
  } catch {
    /* storage unavailable: the run still counts for this session */
  }
  return { scores, isNewBest };
}
