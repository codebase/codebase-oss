/**
 * Canvas 2D boot kernel: logical resolution, letterbox resize, the one
 * delta-clamped render loop, pointer/keyboard state and screenshake. A
 * TypeScript port of the Codebase game kit's engine-canvas.js with the same
 * API, so the rules of thumb transfer: the game draws in LOGICAL units
 * (W x H), the kernel owns the device-pixel-ratio backing store, the CSS
 * letterbox and the single requestAnimationFrame loop, and it clamps delta
 * time to 50 ms so a stalled tab cannot tunnel entities.
 *
 * Differences from the kit: the canvas fits its mount element (not the
 * window) so it lives inside a React layout with safe-area padding, the
 * loop pauses while the document is hidden, and `run` returns the engine.
 * Use it through components/game/GameCanvas.tsx.
 */

export type Vec2 = { x: number; y: number };

export const dist = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);
export const ang = (a: Vec2, b: Vec2): number => Math.atan2(b.y - a.y, b.x - a.x);
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const rnd = (lo: number, hi: number): number => lo + Math.random() * (hi - lo);

/** The longest frame the simulation will ever step, in seconds. */
export const MAX_DT = 0.05;

export interface Pointer extends Vec2 {
  down: boolean;
}

export interface Engine {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  /** Logical width. */
  W: number;
  /** Logical height. */
  H: number;
  /** keydown state by KeyboardEvent.code. */
  keys: Record<string, boolean>;
  /** Pointer in logical coordinates. */
  pointer: Pointer;
  shake(mag: number): void;
  /** Start the loop. `update` receives the clamped delta in seconds. */
  run(update: (dt: number) => void, render: (ctx: CanvasRenderingContext2D) => void): Engine;
  /** Stop the loop; `resume()` continues without a delta jump. */
  stop(): void;
  resume(): void;
  readonly running: boolean;
  /** Re-fit the canvas to its mount; called automatically on resize. */
  resize(): void;
  dispose(): void;
}

export interface EngineOptions {
  /** `contain` letterboxes (default); `cover` fills the mount and crops. */
  fit?: "contain" | "cover";
  /** Pause the loop while the document is hidden (default true). */
  pauseWhenHidden?: boolean;
}

export function createEngine(mount: HTMLElement, W = 800, H = 600, options: EngineOptions = {}): Engine {
  const { fit = "contain", pauseWhenHidden = true } = options;
  const RES = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(W * RES);
  canvas.height = Math.round(H * RES);
  canvas.style.display = "block";
  canvas.style.touchAction = "none"; // taps are game input, never page scroll
  canvas.style.userSelect = "none";
  canvas.tabIndex = 0;
  mount.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D is not available");
  ctx.setTransform(RES, 0, 0, RES, 0, 0); // draw in logical units

  const keys: Record<string, boolean> = {};
  const pointer: Pointer = { x: W / 2, y: H / 2, down: false };
  let shakeAmt = 0;

  // CSS letterbox: keep aspect ratio inside the mount; never resize the backing store.
  function resize() {
    const box = mount.getBoundingClientRect();
    const width = box.width || W;
    const height = box.height || H;
    const s = fit === "cover" ? Math.max(width / W, height / H) : Math.min(width / W, height / H);
    canvas.style.width = `${Math.floor(W * s)}px`;
    canvas.style.height = `${Math.floor(H * s)}px`;
  }
  resize();
  const observer = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  observer?.observe(mount);
  window.addEventListener("resize", resize);

  // Input: set state here, read it in the loop.
  const onKeyDown = (e: KeyboardEvent) => {
    keys[e.code] = true;
    if ((e.code === "Space" || e.code.startsWith("Arrow")) && document.activeElement === canvas) e.preventDefault();
  };
  const onKeyUp = (e: KeyboardEvent) => { keys[e.code] = false; };
  function toLogical(e: PointerEvent) {
    const r = canvas.getBoundingClientRect();
    pointer.x = clamp(((e.clientX - r.left) / r.width) * W, 0, W);
    pointer.y = clamp(((e.clientY - r.top) / r.height) * H, 0, H);
  }
  const onDown = (e: PointerEvent) => { pointer.down = true; toLogical(e); canvas.focus({ preventScroll: true }); };
  const onMove = (e: PointerEvent) => { toLogical(e); };
  const onUp = () => { pointer.down = false; };
  const onContextMenu = (e: Event) => e.preventDefault();
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
  canvas.addEventListener("contextmenu", onContextMenu);

  let raf = 0;
  let last = 0;
  let running = false;
  let updateFn: ((dt: number) => void) | null = null;
  let renderFn: ((ctx: CanvasRenderingContext2D) => void) | null = null;

  const loop = (ts: number) => {
    raf = requestAnimationFrame(loop);
    const dt = last ? Math.min((ts - last) / 1000, MAX_DT) : 0; // clamp: anti-tunneling
    last = ts;
    updateFn?.(dt);
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    if (shakeAmt > 0.1) {
      ctx.translate(rnd(-shakeAmt, shakeAmt), rnd(-shakeAmt, shakeAmt));
      shakeAmt *= 0.88;
    }
    renderFn?.(ctx);
    ctx.restore();
  };

  function stop() {
    if (!running) return;
    running = false;
    cancelAnimationFrame(raf);
    raf = 0;
  }
  function resume() {
    if (running || !updateFn) return;
    running = true;
    last = 0; // the next frame steps dt = 0, not the time spent paused
    raf = requestAnimationFrame(loop);
  }
  const onVisibility = () => {
    if (!pauseWhenHidden) return;
    if (document.hidden) {
      if (running) { stop(); hiddenPaused = true; }
    } else if (hiddenPaused) {
      hiddenPaused = false;
      resume();
    }
  };
  let hiddenPaused = false;
  document.addEventListener("visibilitychange", onVisibility);

  const engine: Engine = {
    canvas,
    ctx,
    W,
    H,
    keys,
    pointer,
    get running() { return running; },
    shake(mag) { shakeAmt = Math.max(shakeAmt, mag); },
    run(update, render) {
      updateFn = update;
      renderFn = render;
      stop();
      resume();
      return engine;
    },
    stop,
    resume,
    resize,
    dispose() {
      stop();
      updateFn = null;
      renderFn = null;
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("contextmenu", onContextMenu);
      document.removeEventListener("visibilitychange", onVisibility);
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
    },
  };
  return engine;
}
