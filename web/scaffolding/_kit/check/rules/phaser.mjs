// @ts-check
/**
 * phaser — the Phaser + Vite tier boots a `new Phaser.Game`, scales with
 * Phaser.Scale.FIT so it fills phones and the preview iframe, and never asks
 * the asset loader for files this procedural tier does not ship.
 */

/** @param {import('../lib.mjs').CheckContext} ctx */
export default function phaser(ctx) {
  const allSrc = ctx.walk('src').filter((f) => f.endsWith('.js')).map(ctx.read).join('\n');
  if (!/new Phaser\.Game\s*\(/.test(allSrc)) {
    ctx.error('missing-phaser-game', 'No `new Phaser.Game({...})` found — the game never boots.', 'src/main.js');
  }
  if (!/Phaser\.Scale\.FIT/.test(allSrc)) {
    ctx.warn('missing-scale-mode', 'Set scale.mode to Phaser.Scale.FIT so the game fills phones and the preview iframe correctly.');
  }
  if (/this\.load\.(image|spritesheet|atlas|audio)\s*\(/.test(allSrc)) {
    ctx.error('asset-loader-used', 'this.load.image/audio() needs an asset file, and this tier ships none. Generate textures with Graphics + generateTexture (see src/textures.js) and audio with src/sfx.js.', 'src/main.js');
  }
}
