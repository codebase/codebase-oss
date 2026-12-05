// Main game file - Platformer Game

import { Player } from './player.js';
import { Level } from './platform.js';
import { PowerUpManager } from './powerup.js';
import { AudioManager } from './utils.js';

// Game constants
const GAME_WIDTH = 800;
const GAME_HEIGHT = 600;
const CANVAS_WIDTH = 800;
const CANVAS_HEIGHT = 600;

// Game state
let canvas, ctx;
let player;
let level;
let powerUpManager;
let audioManager;
let gameState = 'playing'; // 'playing', 'gameover'
let score = 0;
let lastTime = 0;
let gameTime = 0;

// Input state
const keys = {
  left: false,
  right: false,
  jump: false,
  jumpPressed: false
};

// Scale factor for responsive canvas
let scale = 1;

// Level data
const levelData = {
  platforms: [
    { x: 0, y: 560, width: 800, height: 40 },
    { x: 150, y: 450, width: 120, height: 24 },
    { x: 350, y: 380, width: 100, height: 24 },
    { x: 500, y: 300, width: 140, height: 24 },
    { x: 250, y: 220, width: 100, height: 24 },
    { x: 50, y: 150, width: 120, height: 24 },
    { x: 650, y: 200, width: 100, height: 24 },
    { x: 400, y: 480, width: 80, height: 24 }
  ],
  obstacles: [
    { x: 300, y: 520, width: 40, height: 40 },
    { x: 550, y: 520, width: 40, height: 40 }
  ],
  powerupSpawns: [
    { x: 180, y: 410 },
    { x: 380, y: 340 },
    { x: 530, y: 260 },
    { x: 280, y: 180 },
    { x: 80, y: 110 },
    { x: 680, y: 160 },
    { x: 420, y: 440 }
  ]
};

function init() {
  // Get canvas
  canvas = document.getElementById('gameCanvas');
  ctx = canvas.getContext('2d');

  // Set canvas size
  canvas.width = CANVAS_WIDTH;
  canvas.height = CANVAS_HEIGHT;

  // Initialize audio
  audioManager = new AudioManager();

  // Create game objects
  player = new Player(100, 500);
  level = new Level(levelData);
  powerUpManager = new PowerUpManager(levelData.powerupSpawns);

  // Setup input handlers
  setupInput();

  // Setup resize handler
  window.addEventListener('resize', handleResize);
  handleResize();

  // Start game loop
  requestAnimationFrame(gameLoop);
}

function setupInput() {
  // Keyboard input
  document.addEventListener('keydown', (e) => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = true;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = true;
    if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') {
      keys.jump = true;
      // Initialize audio on first interaction
      if (!audioManager.context) {
        audioManager.init();
      }
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.code === 'ArrowLeft' || e.code === 'KeyA') keys.left = false;
    if (e.code === 'ArrowRight' || e.code === 'KeyD') keys.right = false;
    if (e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Space') keys.jump = false;
  });

  // Touch controls
  const touchLeft = document.getElementById('touchLeft');
  const touchRight = document.getElementById('touchRight');
  const touchJump = document.getElementById('touchJump');

  if (touchLeft) {
    touchLeft.addEventListener('touchstart', (e) => {
      e.preventDefault();
      keys.left = true;
      if (!audioManager.context) audioManager.init();
    });
    touchLeft.addEventListener('touchend', (e) => {
      e.preventDefault();
      keys.left = false;
    });
  }

  if (touchRight) {
    touchRight.addEventListener('touchstart', (e) => {
      e.preventDefault();
      keys.right = true;
      if (!audioManager.context) audioManager.init();
    });
    touchRight.addEventListener('touchend', (e) => {
      e.preventDefault();
      keys.right = false;
    });
  }

  if (touchJump) {
    touchJump.addEventListener('touchstart', (e) => {
      e.preventDefault();
      keys.jump = true;
      if (!audioManager.context) audioManager.init();
    });
    touchJump.addEventListener('touchend', (e) => {
      e.preventDefault();
      keys.jump = false;
    });
  }

  // Restart button
  const restartBtn = document.getElementById('restartBtn');
  if (restartBtn) {
    restartBtn.addEventListener('click', restartGame);
  }
}

function handleResize() {
  const container = document.querySelector('.game-container');
  if (!container) return;

  const containerWidth = container.clientWidth;
  const containerHeight = container.clientHeight;

  // Calculate scale to fit
  const scaleX = containerWidth / GAME_WIDTH;
  const scaleY = containerHeight / GAME_HEIGHT;
  scale = Math.min(scaleX, scaleY);
}

function gameLoop(timestamp) {
  const deltaTime = timestamp - lastTime;
  lastTime = timestamp;
  gameTime = timestamp;

  // Update
  if (gameState === 'playing') {
    update(deltaTime);
  }

  // Render
  render(timestamp);

  requestAnimationFrame(gameLoop);
}

function update(deltaTime) {
  // Clamp delta time to prevent physics issues
  const dt = Math.min(deltaTime, 32);

  // Update player
  player.update(dt, keys, level.getPlatforms(), level.getObstacles());

  // Update power-ups
  powerUpManager.update(dt);

  // Check power-up collisions
  const collectedPowerups = powerUpManager.checkCollision(player);
  collectedPowerups.forEach(type => {
    player.applyPowerUp(type, type.duration);
    audioManager.playPowerUp();
    score += 50;
  });

  // Check obstacle collision (game over)
  if (player.checkObstacleCollisions && player.checkObstacleCollisions(level.getObstacles())) {
    gameOver();
  }

  // Check if fallen off screen
  if (player.y > GAME_HEIGHT + 50) {
    gameOver();
  }

  // Update score (time-based)
  if (gameTime % 1000 < 20) {
    score += 1;
  }

  // Update UI
  updateUI();
}

function gameOver() {
  gameState = 'gameover';
  audioManager.playGameOver();

  const gameOverScreen = document.getElementById('gameOverScreen');
  const finalScore = document.getElementById('finalScore');

  if (finalScore) {
    finalScore.textContent = `Score: ${score}`;
  }
  if (gameOverScreen) {
    gameOverScreen.classList.add('visible');
  }
}

function restartGame() {
  player.reset(100, 500);
  powerUpManager = new PowerUpManager(levelData.powerupSpawns);
  score = 0;
  gameState = 'playing';

  const gameOverScreen = document.getElementById('gameOverScreen');
  if (gameOverScreen) {
    gameOverScreen.classList.remove('visible');
  }

  if (audioManager.context) {
    audioManager.playCollect();
  }
}

function updateUI() {
  const scoreValue = document.getElementById('scoreValue');
  const powerupList = document.getElementById('powerupList');
  const powerupTimer = document.getElementById('powerupTimer');

  if (scoreValue) {
    scoreValue.textContent = score;
  }

  if (powerupList && powerupTimer) {
    const activePowerups = player.getActivePowerups();

    if (activePowerups.length > 0) {
      const currentPowerup = activePowerups[0];
      const active = document.createElement('div');
      active.className = 'active-powerup';
      const icon = document.createElement('div');
      icon.className = 'powerup-icon';
      icon.style.background = currentPowerup.type.color;
      const label = document.createElement('span');
      label.textContent = currentPowerup.type.name;
      active.append(icon, label);
      powerupList.replaceChildren(active);
      powerupTimer.textContent = `${Math.ceil(currentPowerup.timer / 1000)}s`;
      powerupTimer.style.display = 'block';
    } else {
      const empty = document.createElement('span');
      empty.style.color = '#7f8c8d';
      empty.style.fontSize = '10px';
      empty.textContent = 'No active power-ups';
      powerupList.replaceChildren(empty);
      powerupTimer.style.display = 'none';
    }
  }
}

function render(time) {
  // Clear canvas
  ctx.fillStyle = '#2C3E50';
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Draw background gradient
  const gradient = ctx.createLinearGradient(0, 0, 0, CANVAS_HEIGHT);
  gradient.addColorStop(0, '#1a252f');
  gradient.addColorStop(0.5, '#2C3E50');
  gradient.addColorStop(1, '#34495E');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CANVAS_WIDTH, CANVAS_HEIGHT);

  // Draw background grid pattern
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
  ctx.lineWidth = 1;
  const gridSize = 40;
  for (let x = 0; x < CANVAS_WIDTH; x += gridSize) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CANVAS_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y < CANVAS_HEIGHT; y += gridSize) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CANVAS_WIDTH, y);
    ctx.stroke();
  }

  // Draw parallax background elements
  drawBackground(time);

  // Draw level
  level.draw(ctx, scale);

  // Draw power-ups
  powerUpManager.draw(ctx, scale, time);

  // Draw player
  player.draw(ctx, scale, time);

  // Draw scanlines effect
  drawScanlines();
}

function drawBackground(time) {
  // Floating particles
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  for (let i = 0; i < 20; i++) {
    const x = (i * 73 + time * 0.02) % CANVAS_WIDTH;
    const y = (i * 47 + Math.sin(time * 0.001 + i) * 20) % CANVAS_HEIGHT;
    const size = 2 + (i % 3);
    ctx.fillRect(x, y, size, size);
  }
}

function drawScanlines() {
  ctx.fillStyle = 'rgba(0, 0, 0, 0.03)';
  for (let y = 0; y < CANVAS_HEIGHT; y += 4) {
    ctx.fillRect(0, y, CANVAS_WIDTH, 2);
  }
}

// Initialize when DOM is ready
document.addEventListener('DOMContentLoaded', init);
