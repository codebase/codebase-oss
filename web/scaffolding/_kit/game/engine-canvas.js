// @ts-check
/**
 * Canvas 2D boot kernel — logical resolution, letterbox resize, the one
 * delta-clamped render loop, input, and screenshake. Hand-rolled (no engine
 * library), distilled from the Codebase Arcade "Debug Protocol" shooter.
 *
 * The game (main.js) draws in LOGICAL units (W×H); this kernel handles the
 * device-pixel-ratio backing store and CSS letterboxing so the game never
 * thinks about real pixels. It owns the single requestAnimationFrame loop and
 * clamps delta time to 50ms so a stalled tab can't tunnel entities.
 */

/** @type {(a:{x:number,y:number}, b:{x:number,y:number}) => number} */
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** @type {(a:{x:number,y:number}, b:{x:number,y:number}) => number} */
export const ang = (a, b) => Math.atan2(b.y - a.y, b.x - a.x);
/** @type {(v:number, lo:number, hi:number) => number} */
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
/** @type {(a:number, b:number, t:number) => number} */
export const lerp = (a, b, t) => a + (b - a) * t;
/** @type {(lo:number, hi:number) => number} */
export const rnd = (lo, hi) => lo + Math.random() * (hi - lo);

/**
 * @typedef {Object} Engine
 * @property {CanvasRenderingContext2D} ctx
 * @property {number} W  logical width
 * @property {number} H  logical height
 * @property {Record<string, boolean>} keys  keydown state by event.code
 * @property {{ x:number, y:number, down:boolean }} pointer  logical coords
 * @property {(mag:number) => void} shake
 * @property {(update:(dt:number)=>void, render:(ctx:CanvasRenderingContext2D)=>void) => void} run
 * @property {() => void} stop
 * @property {() => void} dispose
 */

/**
 * @param {HTMLElement} mount
 * @param {number} [W]
 * @param {number} [H]
 * @returns {Engine}
 */
export function createEngine(mount, W = 800, H = 600) {
  const RES = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement('canvas');
  canvas.width = W * RES;
  canvas.height = H * RES;
  mount.appendChild(canvas);
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  ctx.setTransform(RES, 0, 0, RES, 0, 0); // draw in logical units

  /** @type {Record<string, boolean>} */
  const keys = {};
  const pointer = { x: W / 2, y: H / 2, down: false };
  let shakeAmt = 0;

  // ── CSS letterbox: keep aspect ratio, never resize the backing store ──
  function resize() {
    const s = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = `${W * s}px`;
    canvas.style.height = `${H * s}px`;
  }
  resize();
  window.addEventListener('resize', resize);

  // ── input ──
  const onKeyDown = (/** @type {KeyboardEvent} */ e) => { keys[e.code] = true; };
  const onKeyUp = (/** @type {KeyboardEvent} */ e) => { keys[e.code] = false; };
  /** @param {PointerEvent} e */
  function toLogical(e) {
    const r = canvas.getBoundingClientRect();
    pointer.x = clamp(((e.clientX - r.left) / r.width) * W, 0, W);
    pointer.y = clamp(((e.clientY - r.top) / r.height) * H, 0, H);
  }
  const onDown = (/** @type {PointerEvent} */ e) => { pointer.down = true; toLogical(e); };
  const onMove = (/** @type {PointerEvent} */ e) => { toLogical(e); };
  const onUp = () => { pointer.down = false; };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  let raf = 0;
  let last = 0;

  return {
    ctx,
    W,
    H,
    keys,
    pointer,
    shake(mag) { shakeAmt = Math.max(shakeAmt, mag); },
    run(update, render) {
      const loop = (/** @type {number} */ ts) => {
        raf = requestAnimationFrame(loop);
        const dt = last ? Math.min((ts - last) / 1000, 0.05) : 0; // clamp — anti-tunneling
        last = ts;
        update(dt);
        ctx.clearRect(0, 0, W, H);
        ctx.save();
        if (shakeAmt > 0.1) {
          ctx.translate(rnd(-shakeAmt, shakeAmt), rnd(-shakeAmt, shakeAmt));
          shakeAmt *= 0.88;
        }
        render(ctx);
        ctx.restore();
      };
      raf = requestAnimationFrame(loop);
    },
    stop() { cancelAnimationFrame(raf); },
    dispose() {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', resize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
}
