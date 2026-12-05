// @ts-check
/**
 * Input — keyboard state map + pointer/touch, both always (RULES.md).
 *
 * Shared by every 3D game. `jumpPressed()` is an EDGE-detected action,
 * consumed on read, so a held key fires exactly once; polling `keys['Space']`
 * in the loop would make a character rocket upward for as long as the key is
 * down.
 *
 * Keyboard is polled from a keydown/keyup boolean map keyed by `event.code`
 * (layout-independent). Pointer/touch exposes the current press position so
 * the game can raycast it to the ground each frame. NEVER act inside the
 * event handler — set state, read it in the loop.
 */

/**
 * @typedef {Object} Input
 * @property {() => { x: number, y: number }} axis  -- normalized [-1,1] move vector (diagonals not faster)
 * @property {() => boolean} pointerDown
 * @property {() => { x: number, y: number } | null} pointer  -- last pointer client pos while down
 * @property {() => boolean} jumpPressed  -- edge-detected jump, consumed on read
 * @property {() => boolean} pointerIsMove  -- true when the active press is a movement drag
 * @property {() => {x: number, y: number} | null} lookDelta  -- pointer movement since last read, consumed
 * @property {(code: string) => boolean} keyDown  -- raw held state by KeyboardEvent.code
 * @property {(cb: () => void) => void} onPress  -- any key / tap (menu + retry, also audio unlock)
 * @property {() => void} dispose
 */

/**
 * @param {HTMLElement} target
 * @returns {Input}
 */
export function createInput(target) {
  /** @type {Record<string, boolean>} */
  const keys = {};
  let down = false;
  let px = 0;
  let py = 0;
  // Touch layout: drag the LEFT half to move, tap the RIGHT half to jump.
  // Without the split, a single pointer cannot express both at once.
  let moveDrag = false;
  let jumpEdge = false;
  // Accumulated pointer motion for first-person look. Consumed on read so a
  // dropped frame does not replay the same rotation twice.
  let lookX = 0;
  let lookY = 0;
  /** @type {Array<() => void>} */
  const pressCbs = [];

  const firePress = () => {
    for (const cb of pressCbs) cb();
  };

  const onKeyDown = (/** @type {KeyboardEvent} */ e) => {
    if (!keys[e.code] && (e.code === 'Space' || e.code === 'KeyJ')) jumpEdge = true;
    keys[e.code] = true;
    if (e.code === 'Space') e.preventDefault(); // Space scrolls the page otherwise
    firePress();
  };
  const onKeyUp = (/** @type {KeyboardEvent} */ e) => {
    keys[e.code] = false;
  };
  const onPointerDown = (/** @type {PointerEvent} */ e) => {
    down = true;
    px = e.clientX;
    py = e.clientY;
    moveDrag = e.clientX < window.innerWidth / 2;
    if (!moveDrag) jumpEdge = true;
    firePress();
  };
  const onPointerMove = (/** @type {PointerEvent} */ e) => {
    if (!down) return;
    lookX += e.clientX - px;
    lookY += e.clientY - py;
    px = e.clientX;
    py = e.clientY;
  };
  const onPointerUp = () => {
    down = false;
    moveDrag = false;
  };

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  target.addEventListener('pointerdown', onPointerDown);
  target.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);

  return {
    axis() {
      const x = (keys['ArrowRight'] || keys['KeyD'] ? 1 : 0) - (keys['ArrowLeft'] || keys['KeyA'] ? 1 : 0);
      const y = (keys['ArrowDown'] || keys['KeyS'] ? 1 : 0) - (keys['ArrowUp'] || keys['KeyW'] ? 1 : 0);
      const len = Math.hypot(x, y);
      return len > 0 ? { x: x / len, y: y / len } : { x: 0, y: 0 };
    },
    pointerDown() {
      return down;
    },
    pointer() {
      return down ? { x: px, y: py } : null;
    },
    jumpPressed() {
      const fired = jumpEdge;
      jumpEdge = false;
      return fired;
    },
    pointerIsMove() {
      return down && moveDrag;
    },
    /**
     * Held state of one key, by `KeyboardEvent.code` (layout-independent).
     * For modifiers and one-off bindings that do not belong in `axis()`.
     * @param {string} code
     */
    keyDown(code) {
      return keys[code] === true;
    },
    lookDelta() {
      if (lookX === 0 && lookY === 0) return null;
      const d = { x: lookX, y: lookY };
      lookX = 0;
      lookY = 0;
      return d;
    },
    onPress(cb) {
      pressCbs.push(cb);
    },
    dispose() {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      target.removeEventListener('pointerdown', onPointerDown);
      target.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    },
  };
}
