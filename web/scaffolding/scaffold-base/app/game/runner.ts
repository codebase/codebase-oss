/**
 * Base Dash: an endless runner. One button (tap, Space, ArrowUp) jumps an
 * orb over blocks along a neon track that speeds up for as long as you
 * survive; blue tiles along the way are worth ten points each, distance is
 * worth one per ten units. This file is the whole simulation and renderer;
 * it knows nothing about React or wallets. GameApp.tsx owns the screens.
 *
 * Reshape it freely: the obstacle generator (`spawnAhead`), the physics
 * constants and `drawScene` are the knobs. Keep the structure (state set in
 * `update`, drawn in `render`, callbacks only on change) and the engine's
 * `dt` (already clamped) as the only clock.
 */
import type { Engine } from "@/lib/game/engine";
import { clamp, lerp, rnd } from "@/lib/game/engine";
import type { Input } from "@/lib/game/input";
import { sfx } from "@/lib/game/sfx";

export type Phase = "ready" | "playing" | "over";

export interface RunnerCallbacks {
  /** Fired when the integer score changes. */
  onScore(score: number): void;
  /** Fired on every phase transition with the final score of the run. */
  onPhase(phase: Phase, score: number): void;
}

export interface Runner {
  update(dt: number): void;
  render(ctx: CanvasRenderingContext2D): void;
  dispose(): void;
  start(): void;
  readonly phase: Phase;
}

export const W = 420;
export const H = 700;

const GROUND_Y = Math.round(H * 0.78);
const PLAYER_X = 110;
const PLAYER_R = 16;
const GRAVITY = 2400;
const JUMP_V = -820;
const COYOTE = 0.08;
const START_SPEED = 300;
const MAX_SPEED = 640;
const ACCEL = 11; // px/s per second
const TILE = 22;
const ACCENT = "#0052ff";
const ACCENT_SOFT = "#4b86ff";
const TEXT = "#f6f8fb";

interface Block { x: number; w: number; h: number; passed: boolean }
interface Coin { x: number; y: number; taken: boolean; spin: number }
interface Particle { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string }
interface Star { x: number; y: number; z: number; r: number }

export function createRunner(engine: Engine, input: Input, callbacks: RunnerCallbacks): Runner {
  let phase: Phase = "ready";
  let speed = START_SPEED;
  let distance = 0;
  let coins = 0;
  let score = 0;
  let lastScore = -1;
  let elapsed = 0;
  let overAt = 0;

  let py = GROUND_Y - PLAYER_R;
  let vy = 0;
  let grounded = true;
  let sinceGround = 0;
  let squash = 0;
  const trail: Array<{ x: number; y: number }> = [];

  let blocks: Block[] = [];
  let coinList: Coin[] = [];
  let particles: Particle[] = [];
  let spawnX = W + 120;
  const stars: Star[] = Array.from({ length: 70 }, () => ({ x: rnd(0, W), y: rnd(0, GROUND_Y - 40), z: rnd(0.15, 0.6), r: rnd(0.6, 1.8) }));
  const skyline: Array<{ x: number; w: number; h: number }> = [];
  for (let x = 0; x < W * 2; x += rnd(26, 60)) skyline.push({ x, w: rnd(18, 48), h: rnd(40, 160) });

  function reset() {
    speed = START_SPEED;
    distance = 0;
    coins = 0;
    score = 0;
    lastScore = -1;
    elapsed = 0;
    py = GROUND_Y - PLAYER_R;
    vy = 0;
    grounded = true;
    sinceGround = 0;
    squash = 0;
    trail.length = 0;
    blocks = [];
    coinList = [];
    particles = [];
    spawnX = W + 160;
  }

  function setPhase(next: Phase) {
    phase = next;
    callbacks.onPhase(next, score);
  }

  function start() {
    reset();
    sfx.start();
    setPhase("playing");
    callbacks.onScore(0);
    lastScore = 0;
  }

  /** The jump covers this many px of ground at the current speed. */
  function jumpLength() {
    return speed * ((-2 * JUMP_V) / GRAVITY);
  }

  function spawnAhead() {
    while (spawnX < distance + W + 200) {
      const jump = jumpLength();
      const tall = Math.random() < 0.28;
      const w = tall ? rnd(22, 30) : rnd(28, 46);
      const h = tall ? rnd(74, 96) : rnd(36, 70);
      blocks.push({ x: spawnX, w, h, passed: false });
      // Tiles sit in an arc between this block and the next, high enough to
      // be reached only by jumping.
      if (Math.random() < 0.7) {
        const count = 3;
        const startX = spawnX + w + jump * 0.45;
        for (let i = 0; i < count; i += 1) {
          const t = i / (count - 1);
          coinList.push({ x: startX + i * 30, y: GROUND_Y - 70 - Math.sin(t * Math.PI) * 60, taken: false, spin: rnd(0, Math.PI) });
        }
      }
      // Always clearable: at least one jump length plus landing room.
      spawnX += w + jump * rnd(1.15, 1.9) + 40;
    }
  }

  function burst(x: number, y: number, color: string, n: number, power: number) {
    for (let i = 0; i < n; i += 1) {
      const a = rnd(0, Math.PI * 2);
      const v = rnd(power * 0.3, power);
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80, life: 0, max: rnd(0.35, 0.7), color });
    }
  }

  function die() {
    engine.shake(14);
    sfx.hit();
    burst(PLAYER_X, py, ACCENT_SOFT, 26, 420);
    overAt = elapsed;
    setPhase("over");
  }

  function update(dt: number) {
    elapsed += dt;
    // Idle bob on the start screen; the orb waits on the ground.
    if (phase === "ready") {
      if (input.jumpPressed()) start();
      py = GROUND_Y - PLAYER_R - Math.abs(Math.sin(elapsed * 2.2)) * 8;
      return;
    }
    if (phase === "over") {
      stepParticles(dt);
      // A tap restarts once the crash has registered.
      if (elapsed - overAt > 0.6 && input.jumpPressed()) start();
      return;
    }

    speed = clamp(speed + ACCEL * dt, START_SPEED, MAX_SPEED);
    distance += speed * dt;
    spawnAhead();

    // Player physics with coyote time so a late tap at a ledge still jumps.
    sinceGround = grounded ? 0 : sinceGround + dt;
    if (input.jumpPressed() && (grounded || sinceGround < COYOTE)) {
      vy = JUMP_V;
      grounded = false;
      sinceGround = COYOTE;
      squash = -0.25;
      sfx.jump();
    }
    vy += GRAVITY * dt;
    py += vy * dt;
    if (py >= GROUND_Y - PLAYER_R) {
      if (!grounded) squash = 0.3;
      py = GROUND_Y - PLAYER_R;
      vy = 0;
      grounded = true;
    }
    squash = lerp(squash, 0, Math.min(1, dt * 12));
    trail.unshift({ x: PLAYER_X, y: py });
    if (trail.length > 12) trail.pop();
    for (const point of trail) point.x -= speed * dt;

    // Blocks: scroll, score, collide.
    for (const block of blocks) {
      const sx = block.x - distance;
      if (!block.passed && sx + block.w < PLAYER_X - PLAYER_R) block.passed = true;
      const nearestX = clamp(PLAYER_X, sx, sx + block.w);
      const nearestY = clamp(py, GROUND_Y - block.h, GROUND_Y);
      const dx = PLAYER_X - nearestX;
      const dy = py - nearestY;
      if (dx * dx + dy * dy < (PLAYER_R - 3) * (PLAYER_R - 3)) {
        die();
        return;
      }
    }
    blocks = blocks.filter((block) => block.x - distance + block.w > -40);

    // Tiles.
    for (const coin of coinList) {
      if (coin.taken) continue;
      coin.spin += dt * 4;
      const sx = coin.x - distance;
      if (Math.hypot(sx - PLAYER_X, coin.y - py) < PLAYER_R + TILE * 0.6) {
        coin.taken = true;
        coins += 1;
        sfx.pickup();
        burst(sx, coin.y, ACCENT_SOFT, 8, 180);
      }
    }
    coinList = coinList.filter((coin) => !coin.taken && coin.x - distance > -40);

    stepParticles(dt);

    score = Math.floor(distance / 10) + coins * 10;
    if (score !== lastScore) {
      lastScore = score;
      callbacks.onScore(score);
    }
  }

  function stepParticles(dt: number) {
    for (const p of particles) {
      p.life += dt;
      p.vy += 900 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    particles = particles.filter((p) => p.life < p.max);
  }

  function drawScene(ctx: CanvasRenderingContext2D) {
    // Sky.
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#0b0f1c");
    sky.addColorStop(0.6, "#08090b");
    sky.addColorStop(1, "#05060a");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    // Stars in parallax.
    ctx.fillStyle = "rgba(246, 248, 251, 0.75)";
    for (const star of stars) {
      const x = ((star.x - distance * star.z * 0.08) % W + W) % W;
      ctx.globalAlpha = 0.3 + star.z;
      ctx.beginPath();
      ctx.arc(x, star.y, star.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Skyline.
    ctx.fillStyle = "#10131a";
    for (const b of skyline) {
      const x = ((b.x - distance * 0.25) % (W * 2) + W * 2) % (W * 2) - W / 2;
      ctx.fillRect(x, GROUND_Y - b.h, b.w, b.h);
    }
    ctx.fillStyle = "rgba(0, 82, 255, 0.08)";
    for (const b of skyline) {
      const x = ((b.x - distance * 0.25) % (W * 2) + W * 2) % (W * 2) - W / 2;
      for (let y = GROUND_Y - b.h + 8; y < GROUND_Y - 8; y += 14) ctx.fillRect(x + 4, y, b.w - 8, 3);
    }

    // Ground: a glowing line and a receding grid.
    ctx.fillStyle = "#0b0d12";
    ctx.fillRect(0, GROUND_Y, W, H - GROUND_Y);
    ctx.strokeStyle = "rgba(0, 82, 255, 0.25)";
    ctx.lineWidth = 1;
    const gridOffset = (distance * 1) % 40;
    for (let x = -gridOffset; x < W; x += 40) {
      ctx.beginPath();
      ctx.moveTo(x, GROUND_Y);
      ctx.lineTo((x - W / 2) * 2.4 + W / 2, H);
      ctx.stroke();
    }
    for (let i = 1; i < 6; i += 1) {
      const y = GROUND_Y + (i * i) * 5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }
    ctx.shadowColor = ACCENT;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = ACCENT;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.lineTo(W, GROUND_Y);
    ctx.stroke();
    ctx.shadowBlur = 0;

    // Tiles.
    for (const coin of coinList) {
      const sx = coin.x - distance;
      if (sx < -TILE || sx > W + TILE) continue;
      const s = TILE * (0.7 + 0.3 * Math.abs(Math.cos(coin.spin)));
      ctx.save();
      ctx.translate(sx, coin.y);
      ctx.shadowColor = ACCENT_SOFT;
      ctx.shadowBlur = 10;
      ctx.fillStyle = ACCENT;
      ctx.fillRect(-s / 2, -TILE / 2, s, TILE);
      ctx.fillStyle = "rgba(255,255,255,0.85)";
      ctx.fillRect(-s / 2 + 3, -TILE / 2 + 3, Math.max(0, s - 6), 3);
      ctx.restore();
    }

    // Blocks.
    for (const block of blocks) {
      const sx = block.x - distance;
      if (sx > W + 10 || sx + block.w < -10) continue;
      ctx.fillStyle = "#161a24";
      ctx.fillRect(sx, GROUND_Y - block.h, block.w, block.h);
      ctx.strokeStyle = "#ff5c7c";
      ctx.lineWidth = 2;
      ctx.shadowColor = "#ff5c7c";
      ctx.shadowBlur = 8;
      ctx.strokeRect(sx + 1, GROUND_Y - block.h + 1, block.w - 2, block.h - 2);
      ctx.shadowBlur = 0;
      ctx.fillStyle = "rgba(255, 92, 124, 0.35)";
      ctx.fillRect(sx + 4, GROUND_Y - block.h + 4, block.w - 8, 3);
    }

    // Trail and orb.
    for (let i = trail.length - 1; i >= 0; i -= 1) {
      const t = 1 - i / trail.length;
      ctx.fillStyle = `rgba(75, 134, 255, ${0.05 + t * 0.18})`;
      ctx.beginPath();
      ctx.arc(trail[i].x, trail[i].y, PLAYER_R * (0.4 + t * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    if (phase !== "over") {
      ctx.save();
      ctx.translate(PLAYER_X, py);
      ctx.scale(1 + squash, 1 - squash);
      const orb = ctx.createRadialGradient(-5, -6, 2, 0, 0, PLAYER_R);
      orb.addColorStop(0, "#dbe6ff");
      orb.addColorStop(0.35, ACCENT_SOFT);
      orb.addColorStop(1, ACCENT);
      ctx.shadowColor = ACCENT_SOFT;
      ctx.shadowBlur = 22;
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(0, 0, PLAYER_R, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Particles.
    for (const p of particles) {
      ctx.globalAlpha = 1 - p.life / p.max;
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    ctx.globalAlpha = 1;

    // Speed lines once it gets fast.
    const rush = (speed - START_SPEED) / (MAX_SPEED - START_SPEED);
    if (phase === "playing" && rush > 0.2) {
      ctx.strokeStyle = `rgba(246, 248, 251, ${rush * 0.18})`;
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i += 1) {
        const y = ((i * 97 + distance * 0.7) % (GROUND_Y - 60)) + 30;
        const x = W - ((distance * (2 + i * 0.3)) % (W + 120));
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 60 + rush * 80, y);
        ctx.stroke();
      }
    }

    // In-canvas hint on the start screen (the React overlay carries the copy).
    if (phase === "ready") {
      ctx.fillStyle = TEXT;
      ctx.globalAlpha = 0.5 + Math.sin(elapsed * 3) * 0.2;
      ctx.font = "600 14px ui-sans-serif, system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("tap or press space to jump", W / 2, GROUND_Y + 48);
      ctx.globalAlpha = 1;
    }
  }

  return {
    update,
    render: drawScene,
    dispose() {
      blocks = [];
      coinList = [];
      particles = [];
    },
    start,
    get phase() {
      return phase;
    },
  };
}
