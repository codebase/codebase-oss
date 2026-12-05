// @ts-check
/**
 * Best-score persistence (localStorage, safe in sandboxed iframes where
 * storage may throw). Extend with more keys if the game tracks more than
 * one stat — keep every access inside try/catch.
 *
 * Same module as hiscore.js with the `arena3d.best` storage key the 3D games
 * have always used, kept separate so no existing score moves.
 */

const KEY = 'arena3d.best';

/** @returns {number} */
export function loadBest() {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    return 0;
  }
}

/** @param {number} score */
export function saveBest(score) {
  try {
    const prev = loadBest();
    if (score > prev) localStorage.setItem(KEY, String(score));
  } catch { /* storage unavailable — scores just don't persist */ }
}
