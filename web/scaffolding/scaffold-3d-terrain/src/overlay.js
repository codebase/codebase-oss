// @ts-check
/**
 * Live parameter overlay — backtick or F1 to open.
 *
 * BUILD THIS EARLY AND KEEP IT. Almost all of the distance between "procedural
 * prototype" and "looks finished" is parameter tuning, and you can only close
 * that distance by moving a value and LOOKING at the result. Editing a constant,
 * rebuilding and re-walking to the same spot is slow enough that in practice
 * nobody does it, so the values stay at their first guess and the scene stays at
 * prototype quality.
 *
 * Every slider here writes straight into the live objects; nothing needs a
 * reload except terrain shape, which triggers a regenerate.
 */

/**
 * @typedef {Object} Row
 * @property {string} label
 * @property {number} min
 * @property {number} max
 * @property {number} step
 * @property {() => number} get
 * @property {(v: number) => void} set
 * @property {boolean} [rebuild]  regenerate terrain geometry after changing
 */

/**
 * @param {{ rows: Row[], onRebuild?: () => void, stats: () => string }} cfg
 */
export function createOverlay({ rows, onRebuild, stats }) {
  const root = document.createElement('div');
  root.className = 'overlay hidden';

  const head = document.createElement('div');
  head.className = 'overlay-head';
  head.textContent = 'tuning  ·  ` to close';
  root.appendChild(head);

  const statLine = document.createElement('div');
  statLine.className = 'overlay-stats';
  root.appendChild(statLine);

  for (const row of rows) {
    const wrap = document.createElement('label');
    wrap.className = 'overlay-row';
    const name = document.createElement('span');
    name.className = 'overlay-label';
    name.textContent = row.label;
    const value = document.createElement('span');
    value.className = 'overlay-value';
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(row.min);
    input.max = String(row.max);
    input.step = String(row.step);
    input.value = String(row.get());
    value.textContent = row.get().toFixed(3);

    input.addEventListener('input', () => {
      const v = Number(input.value);
      row.set(v);
      value.textContent = v.toFixed(3);
      if (row.rebuild && onRebuild) onRebuild();
    });
    // The canvas listens on window for movement keys; typing in a slider must
    // not also drive the player.
    input.addEventListener('keydown', (e) => e.stopPropagation());

    wrap.append(name, input, value);
    root.appendChild(wrap);
  }

  document.body.appendChild(root);

  let open = false;
  let statTimer = 0;

  window.addEventListener('keydown', (e) => {
    if (e.key === '`' || e.key === 'F1') {
      e.preventDefault();
      open = !open;
      root.classList.toggle('hidden', !open);
    }
  });

  return {
    isOpen() { return open; },
    /**
     * Refresh the stats line on a throttle. Rebuilding this string every frame
     * allocates 60 strings a second for text nobody can read that fast.
     * @param {number} dt
     */
    update(dt) {
      if (!open) return;
      statTimer += dt;
      if (statTimer < 0.25) return;
      statTimer = 0;
      statLine.textContent = stats();
    },
  };
}
