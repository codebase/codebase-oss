// @ts-check
/**
 * Procedural texture generation for Phaser.
 *
 * This scaffold ships ZERO image files. Phaser's Graphics object draws into an
 * offscreen canvas and `generateTexture()` promotes it to a real texture key,
 * which is the Phaser equivalent of THREE.CanvasTexture — you get sprites with
 * shading, outlines, and detail without a single byte on disk.
 *
 * Generate every texture ONCE in the boot scene. Calling generateTexture in
 * update() leaks GPU textures and will stall the frame.
 */

/**
 * @param {Phaser.Scene} scene
 * @param {string} key
 * @param {number} w
 * @param {number} h
 * @param {(g: Phaser.GameObjects.Graphics) => void} draw
 */
function make(scene, key, w, h, draw) {
  if (scene.textures.exists(key)) return;
  const g = scene.add.graphics();
  draw(g);
  g.generateTexture(key, w, h);
  g.destroy();
}

/**
 * Build the whole sprite sheet for the reference game. Replace these with
 * whatever your game needs — the technique is the point, not the shapes.
 * @param {Phaser.Scene} scene
 */
export function generateTextures(scene) {
  // --- player: a rounded body with a visor and a highlight, not a flat box.
  make(scene, 'player', 28, 36, (g) => {
    g.fillStyle(0x1b2a4a, 1); g.fillRoundedRect(0, 0, 28, 36, 7);
    g.fillStyle(0x3fa9ff, 1); g.fillRoundedRect(2, 2, 24, 32, 6);
    g.fillStyle(0x9be3ff, 1); g.fillRoundedRect(5, 5, 8, 12, 3);   // highlight
    g.fillStyle(0x06121f, 1); g.fillRoundedRect(6, 20, 16, 7, 3);  // visor
  });

  // --- ground tile: top grass lip + speckled soil. The lip is what makes
  //     platforms readable; a solid rectangle reads as a placeholder.
  make(scene, 'ground', 40, 40, (g) => {
    g.fillStyle(0x4a3a2a, 1); g.fillRect(0, 0, 40, 40);
    g.fillStyle(0x5d4a34, 1);
    for (let i = 0; i < 26; i++) {
      g.fillRect(Math.random() * 38, 8 + Math.random() * 30, 3, 3);
    }
    g.fillStyle(0x3fbf6f, 1); g.fillRect(0, 0, 40, 8);
    g.fillStyle(0x5ee08c, 1); g.fillRect(0, 0, 40, 3);
  });

  // --- collectible: a faceted gem with a shine.
  make(scene, 'fruit', 20, 20, (g) => {
    g.fillStyle(0xffb02e, 1);
    g.fillPoints([
      { x: 10, y: 0 }, { x: 20, y: 8 }, { x: 10, y: 20 }, { x: 0, y: 8 },
    ], true);
    g.fillStyle(0xffe08a, 1);
    g.fillPoints([{ x: 10, y: 1 }, { x: 15, y: 7 }, { x: 10, y: 10 }], true);
  });

  // --- hazard: spikes. Red + pointed = unambiguous "this kills you".
  make(scene, 'spike', 40, 20, (g) => {
    g.fillStyle(0xd93a4a, 1);
    for (let i = 0; i < 4; i++) {
      g.fillPoints([
        { x: i * 10, y: 20 }, { x: i * 10 + 5, y: 0 }, { x: i * 10 + 10, y: 20 },
      ], true);
    }
    g.fillStyle(0xff7a86, 1);
    for (let i = 0; i < 4; i++) {
      g.fillPoints([
        { x: i * 10 + 3, y: 20 }, { x: i * 10 + 5, y: 3 }, { x: i * 10 + 6, y: 20 },
      ], true);
    }
  });

  // --- goal flag.
  make(scene, 'goal', 26, 46, (g) => {
    g.fillStyle(0x6b7280, 1); g.fillRect(0, 0, 4, 46);
    g.fillStyle(0x22d3ee, 1);
    g.fillPoints([{ x: 4, y: 2 }, { x: 26, y: 10 }, { x: 4, y: 18 }], true);
  });

  // --- particle dot, used for jump dust and collection bursts.
  make(scene, 'dot', 6, 6, (g) => {
    g.fillStyle(0xffffff, 1); g.fillCircle(3, 3, 3);
  });

  // --- parallax hill bands. Two sizes give real depth for ~zero cost.
  for (const [key, colour, height] of /** @type {Array<[string, number, number]>} */ ([
    ['hill-far', 0x1d2b45, 90], ['hill-near', 0x27395c, 130],
  ])) {
    make(scene, key, 400, height, (g) => {
      g.fillStyle(colour, 1);
      g.beginPath();
      g.moveTo(0, height);
      for (let x = 0; x <= 400; x += 20) {
        g.lineTo(x, height - 40 - Math.sin(x * 0.017) * 30 - Math.sin(x * 0.005) * 20);
      }
      g.lineTo(400, height);
      g.closePath();
      g.fillPath();
    });
  }
}
