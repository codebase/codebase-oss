/**
 * Input: keyboard state map plus pointer/touch, both always. A TypeScript
 * port of the game kit's input.js with the same API.
 *
 * `jumpPressed()` is an EDGE-detected action, consumed on read, so a held
 * key fires exactly once; polling `keys['Space']` in the loop would make a
 * character rocket upward for as long as the key is down. Keyboard is
 * polled from a keydown/keyup boolean map keyed by `event.code`
 * (layout-independent). NEVER act inside an event handler: set state here,
 * read it in the loop.
 *
 * Touch layout: with `splitTouch` (the kit default, for games that move and
 * jump) a drag on the LEFT half moves and a tap on the RIGHT half jumps.
 * One-button games pass `splitTouch: false` so any tap is the action.
 */

export interface Input {
  /** Normalised [-1, 1] move vector; diagonals are not faster. */
  axis(): { x: number; y: number };
  pointerDown(): boolean;
  /** Last pointer client position while down, else null. */
  pointer(): { x: number; y: number } | null;
  /** Edge-detected jump/action, consumed on read. */
  jumpPressed(): boolean;
  /** True when the active press is a movement drag (split-touch layout). */
  pointerIsMove(): boolean;
  /** Pointer movement since the last read, consumed. */
  lookDelta(): { x: number; y: number } | null;
  /** Raw held state by KeyboardEvent.code. */
  keyDown(code: string): boolean;
  /** Any key or tap (menu, retry; also unlocks audio). */
  onPress(cb: () => void): () => void;
  dispose(): void;
}

export interface InputOptions {
  splitTouch?: boolean;
  /** Key codes that count as the jump/action edge. */
  actionKeys?: readonly string[];
}

export function createInput(target: HTMLElement, options: InputOptions = {}): Input {
  const { splitTouch = true, actionKeys = ["Space", "KeyJ", "ArrowUp", "KeyW", "Enter"] } = options;
  const keys: Record<string, boolean> = {};
  let down = false;
  let px = 0;
  let py = 0;
  let moveDrag = false;
  let jumpEdge = false;
  let lookX = 0;
  let lookY = 0;
  const pressCbs = new Set<() => void>();

  const firePress = () => {
    for (const cb of pressCbs) cb();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.repeat) return;
    if (!keys[e.code] && actionKeys.includes(e.code)) jumpEdge = true;
    keys[e.code] = true;
    if (e.code === "Space" && document.activeElement === target) e.preventDefault(); // Space scrolls the page otherwise
    firePress();
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys[e.code] = false;
  };
  const onPointerDown = (e: PointerEvent) => {
    down = true;
    px = e.clientX;
    py = e.clientY;
    if (splitTouch) {
      const r = target.getBoundingClientRect();
      moveDrag = e.clientX < r.left + r.width / 2;
      if (!moveDrag) jumpEdge = true;
    } else {
      moveDrag = false;
      jumpEdge = true;
    }
    firePress();
  };
  const onPointerMove = (e: PointerEvent) => {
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

  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  target.addEventListener("pointerdown", onPointerDown);
  target.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("pointercancel", onPointerUp);

  return {
    axis() {
      const x = (keys.ArrowRight || keys.KeyD ? 1 : 0) - (keys.ArrowLeft || keys.KeyA ? 1 : 0);
      const y = (keys.ArrowDown || keys.KeyS ? 1 : 0) - (keys.ArrowUp || keys.KeyW ? 1 : 0);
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
      pressCbs.add(cb);
      return () => { pressCbs.delete(cb); };
    },
    dispose() {
      pressCbs.clear();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    },
  };
}
