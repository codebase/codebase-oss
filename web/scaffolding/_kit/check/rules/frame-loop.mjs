// @ts-check
/**
 * frame-loop — advisory warnings about the render loop: exactly one owner,
 * clamped delta time, capped pixel ratio.
 *
 * Options:
 *   mode      'canvas' — a hand-rolled Canvas 2D kernel in src/engine.js owns
 *             requestAnimationFrame; game modules must not start their own
 *             loop (`competing-loop`), the kernel clamps dt (`unclamped-delta`)
 *             and index.html offers a mount (`no-canvas-mount`).
 *             'three' — a Three.js / bundled game: `uncapped-pixel-ratio`,
 *             `unclamped-delta` (getDelta without Math.min) and `setinterval-loop`
 *             across every src module.
 *   extraRaf  three mode only: when set, any requestAnimationFrame() in game
 *             code is `extra-raf-loop`; the string names the loop owner.
 */

/**
 * Does the kernel clamp its frame delta? Any of: `Math.min(dt, cap)`,
 * `if (dt > cap) dt = cap`, `dt = dt > cap ? cap : dt`, or a clamp helper.
 * (A bare `0.05` anywhere in the file used to count — a colour alpha or a
 * friction constant passed as a clamp.)
 * @param {string} source
 */
export function hasDeltaClamp(source) {
  return /Math\.min\s*\(/.test(source)
    || /\bclamp\w*\s*\(/i.test(source)
    || /\b(\w*(?:dt|delta|elapsed|step)\w*)\s*>\s*[\d.]+\s*\)?\s*\{?\s*\1\s*=/.test(source)
    || /\b(\w*(?:dt|delta|elapsed|step)\w*)\s*>\s*([\d.]+)\s*\?\s*\2\s*:\s*\1\b/.test(source);
}

/**
 * @param {import('../lib.mjs').CheckContext} ctx
 * @param {{ mode?: 'canvas' | 'three', extraRaf?: string }} options
 */
export default function frameLoop(ctx, options = {}) {
  const srcFiles = ctx.walk('src').filter((f) => f.endsWith('.js'));

  if (options.mode === 'canvas') {
    const html = ctx.read('index.html');
    if (html && !/type=["']importmap["']/.test(html) && !/<div id=["']app["']/.test(html) && !/<canvas/.test(html)) {
      ctx.warn('no-canvas-mount', 'index.html has no #app mount or <canvas> — the engine appends the canvas to #app.', 'index.html');
    }
    const engineSrc = ctx.read('src/engine.js');
    if (/requestAnimationFrame/.test(engineSrc) && !hasDeltaClamp(engineSrc)) {
      ctx.warn('unclamped-delta', 'The loop delta looks unclamped. Clamp with Math.min(dt, 0.05) so a stalled tab does not tunnel entities.');
    }
    for (const file of srcFiles.filter((f) => f !== 'src/engine.js')) {
      if (/requestAnimationFrame|setInterval\s*\(/.test(ctx.read(file))) {
        ctx.warn('competing-loop', 'A second render/update loop (requestAnimationFrame/setInterval) competes with the engine loop. Use engine.run() only.', file);
      }
    }
    return;
  }

  const allSrc = srcFiles.map(ctx.read).join('\n');
  if (/setPixelRatio\s*\(\s*window\.devicePixelRatio\s*\)/.test(allSrc)) {
    ctx.warn('uncapped-pixel-ratio', 'setPixelRatio(window.devicePixelRatio) is uncapped — high-DPR phones melt. Use Math.min(window.devicePixelRatio, 2).');
  }
  if (/getDelta\s*\(\s*\)/.test(allSrc) && !/Math\.min\([^)]*getDelta/.test(allSrc)) {
    ctx.warn('unclamped-delta', 'getDelta() looks unclamped. Clamp with Math.min(getDelta(), 1/20) so a backgrounded tab does not tunnel physics.');
  }
  if (/setInterval\s*\(/.test(allSrc)) {
    ctx.warn('setinterval-loop', 'setInterval() in game code usually means a second, competing update loop. Drive timing from the engine loop instead.');
  }
  if (options.extraRaf && /requestAnimationFrame\s*\(/.test(allSrc)) {
    ctx.warn('extra-raf-loop', `requestAnimationFrame() in game code means a second, competing loop — ${options.extraRaf}`);
  }
}
