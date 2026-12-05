// @ts-check
/**
 * CANOPY DASH — reference game for scaffold-2d-platformer (Phaser 3, arcade physics).
 *
 * A side-scrolling platformer: run, jump, collect fruit, dodge spikes, reach the
 * flag. Everything here is a DEFAULT you may replace (see RULES.md "Creative
 * Latitude"). What you should KEEP is the shape:
 *
 *   - Phaser owns the loop — never add requestAnimationFrame/setInterval
 *   - `update(_, delta)` scales motion by delta, not by frame count
 *   - textures are generated procedurally in a boot scene (textures.js)
 *   - coyote time + jump buffer + variable jump height: the three things that
 *     separate a platformer that feels good from one that feels broken
 */
import Phaser from 'phaser';
import { generateTextures } from './textures.js';
import { sfx } from './sfx.js';
import { loadBest, saveBest } from './hiscore.js';

const W = 800;
const H = 450;
const TILE = 40;
const RUN_SPEED = 260;
const JUMP_VELOCITY = -620;
const COYOTE_MS = 110;   // grace period to still jump just after leaving a ledge
const BUFFER_MS = 130;   // grace period for a jump pressed just before landing

class BootScene extends Phaser.Scene {
  constructor() { super('boot'); }
  create() {
    generateTextures(this);
    this.scene.start('menu');
  }
}

class MenuScene extends Phaser.Scene {
  constructor() { super('menu'); }
  create() {
    this.cameras.main.setBackgroundColor('#0f1626');
    this.add.text(W / 2, H / 2 - 50, 'CANOPY DASH', {
      fontFamily: 'system-ui, sans-serif', fontSize: '46px', color: '#22d3ee',
    }).setOrigin(0.5);
    this.add.text(W / 2, H / 2 + 6, 'arrows / A-D to run · up or W to jump · tap to move & jump', {
      fontFamily: 'system-ui, sans-serif', fontSize: '17px', color: '#94a3b8',
    }).setOrigin(0.5);
    const prompt = this.add.text(W / 2, H / 2 + 60, 'press / tap to start', {
      fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: '#facc15',
    }).setOrigin(0.5);
    this.tweens.add({ targets: prompt, alpha: 0.35, duration: 700, yoyo: true, repeat: -1 });

    // The first press doubles as the browser's audio-unlock gesture.
    const go = () => this.scene.start('play', { level: 1, score: 0 });
    this.input.keyboard?.once('keydown', go);
    this.input.once('pointerdown', go);
  }
}

class PlayScene extends Phaser.Scene {
  /** @type {number} */
  level = 1;
  /** @type {number} */
  score = 0;
  /** @type {Phaser.Physics.Arcade.Sprite} */
  player = /** @type {any} */ (null);
  /** @type {Phaser.Physics.Arcade.StaticGroup} */
  solids = /** @type {any} */ (null);
  /** @type {Phaser.Physics.Arcade.StaticGroup} */
  hazards = /** @type {any} */ (null);
  /** @type {Phaser.Physics.Arcade.StaticGroup} */
  fruit = /** @type {any} */ (null);
  /** @type {Phaser.Physics.Arcade.StaticGroup} */
  goal = /** @type {any} */ (null);
  /** @type {Phaser.Types.Input.Keyboard.CursorKeys | undefined} */
  cursors;
  /** @type {{ W: Phaser.Input.Keyboard.Key, A: Phaser.Input.Keyboard.Key, D: Phaser.Input.Keyboard.Key } | undefined} */
  wasd;
  /** @type {Phaser.GameObjects.Text} */
  hud = /** @type {any} */ (null);
  /** @type {Phaser.GameObjects.Particles.ParticleEmitter} */
  burst = /** @type {any} */ (null);
  /** @type {number} */
  lastGroundedAt = 0;
  /** @type {number} */
  jumpQueuedAt = -9999;
  /** @type {boolean} */
  dead = false;

  constructor() { super('play'); }

  /** @param {{ level: number, score: number }} data */
  init(data) {
    this.level = data.level || 1;
    this.score = data.score || 0;
  }

  create() {
    this.cameras.main.setBackgroundColor('#0f1626');
    const width = 2400 + this.level * 500;
    this.physics.world.setBounds(0, -400, width, H + 500);
    this.cameras.main.setBounds(0, -400, width, H + 500);

    this.buildParallax(width);
    this.buildLevel(width);

    this.player = this.physics.add.sprite(80, H - 200, 'player');
    this.player.setCollideWorldBounds(false);
    /** @type {Phaser.Physics.Arcade.Body} */ (this.player.body).setSize(24, 34);
    this.physics.add.collider(this.player, this.solids);
    this.physics.add.overlap(this.player, this.fruit, this.collect, undefined, this);
    this.physics.add.overlap(this.player, this.hazards, this.die, undefined, this);
    this.physics.add.overlap(this.player, this.goal, this.win, undefined, this);

    this.cameras.main.startFollow(this.player, true, 0.12, 0.12);
    this.cameras.main.setDeadzone(120, 90);

    this.cursors = this.input.keyboard?.createCursorKeys();
    this.wasd = /** @type {{ W: Phaser.Input.Keyboard.Key, A: Phaser.Input.Keyboard.Key, D: Phaser.Input.Keyboard.Key } | undefined} */ (
      this.input.keyboard?.addKeys('W,A,D')
    );

    this.lastGroundedAt = 0;
    this.jumpQueuedAt = -9999;
    this.dead = false;

    this.hud = this.add.text(14, 12, '', {
      fontFamily: 'system-ui, sans-serif', fontSize: '22px', color: '#facc15',
    }).setScrollFactor(0).setDepth(10);
    this.updateHud();

    this.burst = this.add.particles(0, 0, 'dot', {
      speed: { min: 60, max: 200 }, lifespan: 400, quantity: 10,
      scale: { start: 1, end: 0 }, emitting: false,
    }).setDepth(9);
  }

  /** Two scrolling bands of hills. Cheapest possible sense of depth. */
  buildParallax(/** @type {number} */ width) {
    for (const [key, factor, y] of /** @type {Array<[string, number, number]>} */ ([
      ['hill-far', 0.25, H - 90], ['hill-near', 0.5, H - 70],
    ])) {
      for (let x = 0; x < width + 400; x += 400) {
        this.add.image(x, y, key).setOrigin(0, 0).setScrollFactor(factor).setDepth(-2);
      }
    }
  }

  /**
   * Procedural level: a run of ground segments separated by gaps, with
   * floating platforms, fruit and spikes. A gap is only ever as wide as the
   * player can actually clear — an impossible jump reads as a broken game.
   */
  buildLevel(/** @type {number} */ width) {
    this.solids = this.physics.add.staticGroup();
    this.hazards = this.physics.add.staticGroup();
    this.fruit = this.physics.add.staticGroup();

    const groundY = H - TILE / 2;
    const maxGap = 4; // tiles — comfortably clearable at RUN_SPEED/JUMP_VELOCITY
    let x = 0;
    while (x * TILE < width) {
      const run = 5 + Math.floor(Math.random() * 7);
      for (let i = 0; i < run && x * TILE < width; i++, x++) {
        this.solids.create(x * TILE + TILE / 2, groundY, 'ground');
        if (Math.random() < 0.10 && i > 1 && i < run - 1) {
          this.hazards.create(x * TILE + TILE / 2, groundY - TILE / 2 - 10, 'spike');
        }
        if (Math.random() < 0.18) {
          this.fruit.create(x * TILE + TILE / 2, groundY - TILE * 1.1, 'fruit');
        }
      }
      // A floating platform over the gap gives a second, safer route.
      const gap = 2 + Math.floor(Math.random() * (maxGap - 1));
      if (Math.random() < 0.7) {
        const px = (x + gap / 2) * TILE;
        const py = groundY - TILE * (2.5 + Math.random() * 1.5);
        for (let i = -1; i <= 1; i++) this.solids.create(px + i * TILE, py, 'ground');
        this.fruit.create(px, py - TILE, 'fruit');
      }
      x += gap;
    }
    this.goal = this.physics.add.staticGroup();
    this.goal.create(width - TILE, groundY - TILE, 'goal');
    for (let i = 0; i < 4; i++) this.solids.create(width - TILE * i, groundY, 'ground');
  }

  updateHud() {
    this.hud.setText(`Score ${this.score}   Level ${this.level}`);
  }

  /** @param {any} _player @param {any} item */
  collect(_player, item) {
    item.destroy();
    this.score += 10;
    this.updateHud();
    sfx.pickup();
    this.burst.emitParticleAt(item.x, item.y, 8);
  }

  die() {
    if (this.dead) return;
    this.dead = true;
    sfx.hit();
    this.cameras.main.shake(240, 0.014);
    this.player.setTint(0xff4d5e);
    this.player.setVelocity(0, -300);
    this.time.delayedCall(700, () => {
      this.scene.start('gameover', { score: this.score, level: this.level });
    });
  }

  win() {
    if (this.dead) return;
    this.dead = true;
    sfx.win();
    this.score += 50;
    this.time.delayedCall(500, () => {
      this.scene.start('play', { level: this.level + 1, score: this.score });
    });
  }

  /** @param {number} time @param {number} delta */
  update(time, delta) {
    if (this.dead) return;
    const body = /** @type {Phaser.Physics.Arcade.Body} */ (this.player.body);
    const dt = delta / 1000;

    const left = this.cursors?.left.isDown || this.wasd?.A.isDown;
    const right = this.cursors?.right.isDown || this.wasd?.D.isDown;
    let dir = (right ? 1 : 0) - (left ? 1 : 0);

    // Touch: the half of the screen you press is the direction; pressing the
    // upper third also jumps. One finger has to express both.
    const p = this.input.activePointer;
    let touchJump = false;
    if (p.isDown) {
      dir = p.x < this.scale.width / 2 ? -1 : 1;
      touchJump = p.y < this.scale.height * 0.45;
    }

    this.player.setVelocityX(dir * RUN_SPEED);
    if (dir) this.player.setFlipX(dir < 0);

    if (body.blocked.down || body.touching.down) this.lastGroundedAt = time;

    const jumpHeld = this.cursors?.up.isDown || this.wasd?.W.isDown || this.cursors?.space.isDown || touchJump;
    const jumpJustPressed =
      Phaser.Input.Keyboard.JustDown(/** @type {any} */ (this.cursors?.up))
      || Phaser.Input.Keyboard.JustDown(/** @type {any} */ (this.wasd?.W))
      || Phaser.Input.Keyboard.JustDown(/** @type {any} */ (this.cursors?.space))
      || (touchJump && p.getDuration() < 60);
    if (jumpJustPressed) this.jumpQueuedAt = time;

    // Coyote time + jump buffer: the two forgiveness windows that make a
    // platformer feel responsive rather than punishing.
    const canCoyote = time - this.lastGroundedAt <= COYOTE_MS;
    const buffered = time - this.jumpQueuedAt <= BUFFER_MS;
    if (canCoyote && buffered) {
      this.player.setVelocityY(JUMP_VELOCITY);
      this.jumpQueuedAt = -9999;
      this.lastGroundedAt = -9999;
      sfx.blip();
      this.burst.emitParticleAt(this.player.x, this.player.y + 18, 5);
    }

    // Variable jump height: releasing early cuts the rise. Without this every
    // jump is the same height and the character feels weightless.
    if (!jumpHeld && body.velocity.y < 0) {
      this.player.setVelocityY(body.velocity.y + 1800 * dt);
    }

    if (this.player.y > H + 300) this.die();
  }
}

class GameOverScene extends Phaser.Scene {
  /** @type {number} */
  score = 0;
  /** @type {number} */
  level = 1;

  constructor() { super('gameover'); }
  /** @param {{ score: number, level: number }} data */
  init(data) { this.score = data.score; this.level = data.level; }
  create() {
    const best = Math.max(loadBest(), this.score);
    saveBest(this.score);
    this.cameras.main.setBackgroundColor('#0f1626');
    this.add.text(W / 2, H / 2 - 40, 'YOU FELL', {
      fontFamily: 'system-ui, sans-serif', fontSize: '44px', color: '#f87171',
    }).setOrigin(0.5);
    this.add.text(W / 2, H / 2 + 14, `Score ${this.score} · Level ${this.level} · Best ${best}`, {
      fontFamily: 'system-ui, sans-serif', fontSize: '19px', color: '#94a3b8',
    }).setOrigin(0.5);
    const prompt = this.add.text(W / 2, H / 2 + 64, 'press / tap to retry', {
      fontFamily: 'system-ui, sans-serif', fontSize: '20px', color: '#facc15',
    }).setOrigin(0.5);
    this.tweens.add({ targets: prompt, alpha: 0.35, duration: 700, yoyo: true, repeat: -1 });

    // ~0.5s lockout so the death input doesn't instantly restart the run.
    this.time.delayedCall(500, () => {
      const go = () => this.scene.start('play', { level: 1, score: 0 });
      this.input.keyboard?.once('keydown', go);
      this.input.once('pointerdown', go);
    });
  }
}

new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'app',
  backgroundColor: '#0f1626',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: W,
    height: H,
  },
  physics: {
    default: 'arcade',
    arcade: { gravity: { x: 0, y: 1800 }, debug: false },
  },
  scene: [BootScene, MenuScene, PlayScene, GameOverScene],
});
