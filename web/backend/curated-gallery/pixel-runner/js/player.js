// Player class for the platformer game

import { aabbCollision } from './utils.js';

export class Player {
  constructor(x, y) {
    this.x = x;
    this.y = y;
    this.width = 28;
    this.height = 36;

    // Physics
    this.velocityX = 0;
    this.velocityY = 0;
    this.gravity = 0.5;
    this.groundFriction = 0.85;
    this.airResistance = 0.95;

    // Movement
    this.speed = 5;
    this.jumpForce = -12;
    this.canDoubleJump = false;
    this.hasDoubleJumped = false;

    // State
    this.onGround = false;
    this.facing = 1; // 1 = right, -1 = left

    // Power-up effects
    this.activePowerups = [];
    this.speedMultiplier = 1;
    this.invincible = false;
    this.jumpMultiplier = 1;

    // Visual
    this.color = '#F1C40F';
    this.animFrame = 0;
    this.animTimer = 0;
    this.squash = 1;
    this.stretch = 1;

    // Trail effect
    this.trail = [];
    this.maxTrailLength = 5;
  }

  update(deltaTime, keys, platforms, obstacles) {
    // Handle input
    this.handleInput(keys);

    // Apply power-up timers
    this.updatePowerups(deltaTime);

    // Apply physics
    this.applyPhysics(deltaTime);

    // Check collisions
    this.checkPlatformCollisions(platforms);

    // Check obstacle collisions
    if (!this.invincible) {
      this.checkObstacleCollisions(obstacles);
    }

    // Update animation
    this.updateAnimation(deltaTime);

    // Update trail
    this.updateTrail();

    // Keep in bounds
    this.clampToBounds();
  }

  handleInput(keys) {
    const moveSpeed = this.speed * this.speedMultiplier;

    if (keys.left) {
      this.velocityX = -moveSpeed;
      this.facing = -1;
    } else if (keys.right) {
      this.velocityX = moveSpeed;
      this.facing = 1;
    } else {
      this.velocityX *= this.onGround ? this.groundFriction : this.airResistance;
    }

    if (keys.jump) {
      if (!keys.jumpPressed) {
        if (this.onGround) {
          this.jump();
          keys.jumpPressed = true;
        } else if (this.canDoubleJump && !this.hasDoubleJumped) {
          this.doubleJump();
          keys.jumpPressed = true;
        }
      }
    } else {
      keys.jumpPressed = false;
    }
  }

  jump() {
    this.velocityY = this.jumpForce * this.jumpMultiplier;
    this.onGround = false;
    this.squash = 0.6;
    this.stretch = 1.4;
  }

  doubleJump() {
    this.velocityY = this.jumpForce * 0.9 * this.jumpMultiplier;
    this.hasDoubleJumped = true;
    this.squash = 0.7;
    this.stretch = 1.3;
  }

  applyPhysics(deltaTime) {
    // Apply gravity
    this.velocityY += this.gravity;

    // Apply velocity
    this.x += this.velocityX;
    this.y += this.velocityY;
  }

  checkPlatformCollisions(platforms) {
    this.onGround = false;

    for (const platform of platforms) {
      const bounds = platform.getBounds();

      if (aabbCollision(this.getBounds(), bounds)) {
        // Determine collision side
        const overlapLeft = (this.x + this.width) - bounds.x;
        const overlapRight = (bounds.x + bounds.width) - this.x;
        const overlapTop = (this.y + this.height) - bounds.y;
        const overlapBottom = (bounds.y + bounds.height) - this.y;

        const minOverlapX = Math.min(overlapLeft, overlapRight);
        const minOverlapY = Math.min(overlapTop, overlapBottom);

        if (minOverlapY < minOverlapX) {
          if (overlapTop < overlapBottom && this.velocityY >= 0) {
            // Landing on top
            this.y = bounds.y - this.height;
            this.velocityY = 0;
            this.onGround = true;
            this.hasDoubleJumped = false;

            // Landing squash
            if (this.velocityY > 5) {
              this.squash = 1.3;
              this.stretch = 0.7;
            }
          } else if (overlapBottom < overlapTop && this.velocityY < 0) {
            // Hitting from below
            this.y = bounds.y + bounds.height;
            this.velocityY = 0;
          }
        } else {
          if (overlapLeft < overlapRight) {
            this.x = bounds.x - this.width;
          } else {
            this.x = bounds.x + bounds.width;
          }
          this.velocityX = 0;
        }
      }
    }
  }

  checkObstacleCollisions(obstacles) {
    for (const obstacle of obstacles) {
      const bounds = obstacle.getBounds();

      if (aabbCollision(this.getBounds(), bounds)) {
        return true; // Collision detected
      }
    }
    return false;
  }

  updatePowerups(deltaTime) {
    // Update active power-ups
    this.activePowerups = this.activePowerups.filter(p => {
      p.timer -= deltaTime;
      return p.timer > 0;
    });

    // Reset multipliers
    this.speedMultiplier = 1;
    this.invincible = false;
    this.jumpMultiplier = 1;

    // Apply active power-up effects
    this.activePowerups.forEach(p => {
      if (p.type.id === 'speed') {
        this.speedMultiplier = 2;
      } else if (p.type.id === 'invincible') {
        this.invincible = true;
      } else if (p.type.id === 'highJump') {
        this.jumpMultiplier = 1.5;
      }
    });
  }

  applyPowerUp(type, duration) {
    // Remove existing power-up of same type
    this.activePowerups = this.activePowerups.filter(p => p.type.id !== type.id);

    // Add new power-up
    this.activePowerups.push({
      type: type,
      timer: duration
    });
  }

  updateAnimation(deltaTime) {
    // Squash and stretch recovery
    this.squash += (1 - this.squash) * 0.2;
    this.stretch += (1 - this.stretch) * 0.2;

    // Walk animation
    if (Math.abs(this.velocityX) > 0.5 && this.onGround) {
      this.animTimer += deltaTime;
      if (this.animTimer > 100) {
        this.animFrame = (this.animFrame + 1) % 4;
        this.animTimer = 0;
      }
    } else {
      this.animFrame = 0;
    }
  }

  updateTrail() {
    this.trail.unshift({ x: this.x, y: this.y });
    if (this.trail.length > this.maxTrailLength) {
      this.trail.pop();
    }
  }

  clampToBounds() {
    if (this.x < 0) this.x = 0;
    if (this.y < 0) {
      this.y = 0;
      this.velocityY = 0;
    }
  }

  draw(ctx, scale = 1, time = 0) {
    const x = this.x * scale;
    const y = this.y * scale;
    const w = this.width * scale;
    const h = this.height * scale;

    // Draw trail
    if (this.speedMultiplier > 1) {
      this.trail.forEach((pos, i) => {
        const alpha = (1 - i / this.maxTrailLength) * 0.3;
        ctx.fillStyle = `rgba(52, 152, 219, ${alpha})`;
        ctx.fillRect(pos.x * scale, pos.y * scale, w, h);
      });
    }

    // Draw invincibility glow
    if (this.invincible) {
      const glowIntensity = 0.5 + Math.sin(time * 0.01) * 0.3;
      ctx.shadowColor = '#9B59B6';
      ctx.shadowBlur = 20 * glowIntensity;
    }

    // Calculate squash/stretch
    const drawW = w * this.squash;
    const drawH = h * this.stretch;
    const offsetX = (w - drawW) / 2;
    const offsetY = h - drawH;

    // Body
    ctx.fillStyle = this.color;
    ctx.fillRect(x + offsetX, y + offsetY, drawW, drawH);

    // Body outline
    ctx.strokeStyle = '#d4ac0d';
    ctx.lineWidth = 2 * scale;
    ctx.strokeRect(x + offsetX, y + offsetY, drawW, drawH);

    // Face direction indicator
    const eyeX = this.facing > 0 ? x + drawW * 0.6 : x + drawW * 0.2;
    const eyeY = y + offsetY + drawH * 0.25;

    // Eyes
    ctx.fillStyle = '#2C3E50';
    ctx.fillRect(eyeX, eyeY, 4 * scale, 4 * scale);
    ctx.fillRect(eyeX + (this.facing > 0 ? 6 : -2) * scale, eyeY, 4 * scale, 4 * scale);

    // Eye shine
    ctx.fillStyle = '#fff';
    ctx.fillRect(eyeX + 1 * scale, eyeY + 1 * scale, 2 * scale, 2 * scale);
    ctx.fillRect(eyeX + (this.facing > 0 ? 7 : -1) * scale, eyeY + 1 * scale, 2 * scale, 2 * scale);

    // Legs animation
    if (Math.abs(this.velocityX) > 0.5 && this.onGround) {
      const legOffset = Math.sin(this.animFrame * Math.PI / 2) * 4 * scale;
      ctx.fillStyle = '#d4ac0d';
      ctx.fillRect(x + offsetX + 4 * scale, y + offsetY + drawH - 2 * scale, 6 * scale, 4 * scale + legOffset);
      ctx.fillRect(x + offsetX + drawW - 10 * scale, y + offsetY + drawH - 2 * scale, 6 * scale, 4 * scale - legOffset);
    }

    // High jump indicator
    if (this.jumpMultiplier > 1) {
      ctx.fillStyle = 'rgba(230, 126, 34, 0.3)';
      ctx.beginPath();
      ctx.arc(x + drawW / 2, y + drawH / 2, drawW * 0.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.shadowBlur = 0;
  }

  getBounds() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height
    };
  }

  reset(x, y) {
    this.x = x;
    this.y = y;
    this.velocityX = 0;
    this.velocityY = 0;
    this.activePowerups = [];
    this.speedMultiplier = 1;
    this.invincible = false;
    this.jumpMultiplier = 1;
    this.onGround = false;
    this.hasDoubleJumped = false;
    this.trail = [];
  }

  getActivePowerups() {
    return this.activePowerups;
  }
}
