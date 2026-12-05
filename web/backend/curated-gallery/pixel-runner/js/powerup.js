// Power-up class for the platformer game

export const POWERUP_TYPES = {
  SPEED: {
    id: 'speed',
    name: 'SPEED',
    color: '#3498DB',
    duration: 5000,
    description: '2x Speed'
  },
  INVINCIBLE: {
    id: 'invincible',
    name: 'SHIELD',
    color: '#9B59B6',
    duration: 4000,
    description: 'Invincible'
  },
  HIGH_JUMP: {
    id: 'highJump',
    name: 'JUMP',
    color: '#E67E22',
    duration: 6000,
    description: 'High Jump'
  }
};

export class PowerUp {
  constructor(x, y, type) {
    this.x = x;
    this.y = y;
    this.width = 24;
    this.height = 24;
    this.type = type || this.getRandomType();
    this.collected = false;
    this.bobOffset = Math.random() * Math.PI * 2;
    this.glowPhase = Math.random() * Math.PI * 2;
  }

  getRandomType() {
    const types = Object.values(POWERUP_TYPES);
    return types[Math.floor(Math.random() * types.length)];
  }

  draw(ctx, scale = 1, time = 0) {
    if (this.collected) return;

    const x = this.x * scale;
    const y = this.y * scale;
    const w = this.width * scale;
    const h = this.height * scale;

    // Bobbing animation
    const bob = Math.sin(time * 0.003 + this.bobOffset) * 5 * scale;
    const drawY = y + bob;

    // Outer glow
    const glowIntensity = 0.5 + Math.sin(time * 0.005 + this.glowPhase) * 0.3;
    ctx.shadowColor = this.type.color;
    ctx.shadowBlur = 15 * scale * glowIntensity;

    // Background circle
    ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.beginPath();
    ctx.arc(x + w / 2, drawY + h / 2, w / 2 + 2 * scale, 0, Math.PI * 2);
    ctx.fill();

    // Main body
    ctx.fillStyle = this.type.color;
    ctx.beginPath();
    ctx.arc(x + w / 2, drawY + h / 2, w / 2, 0, Math.PI * 2);
    ctx.fill();

    // Inner highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.4)';
    ctx.beginPath();
    ctx.arc(x + w / 2 - 3 * scale, drawY + h / 2 - 3 * scale, w / 4, 0, Math.PI * 2);
    ctx.fill();

    // Icon based on type
    ctx.fillStyle = '#fff';
    ctx.font = `${10 * scale}px "Press Start 2P", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    let icon = '?';
    if (this.type.id === 'speed') icon = '▶';
    else if (this.type.id === 'invincible') icon = '★';
    else if (this.type.id === 'highJump') icon = '▲';

    ctx.fillText(icon, x + w / 2, drawY + h / 2 + 1 * scale);

    ctx.shadowBlur = 0;
  }

  update(deltaTime) {
    // Floating animation handled in draw
  }

  getBounds() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height
    };
  }

  collect() {
    this.collected = true;
    return this.type;
  }

  respawn(x, y) {
    this.x = x;
    this.y = y;
    this.collected = false;
    this.type = this.getRandomType();
  }
}

export class PowerUpManager {
  constructor(spawns) {
    this.powerups = [];
    this.spawns = spawns || [];
    this.respawnTimer = 0;
    this.respawnDelay = 3000;

    // Create initial power-ups
    this.spawns.forEach((spawn, index) => {
      if (index < 3) { // Start with 3 power-ups
        this.powerups.push(new PowerUp(spawn.x, spawn.y));
      }
    });
  }

  update(deltaTime) {
    // Update existing power-ups
    this.powerups.forEach(p => p.update(deltaTime));

    // Check for respawn
    const collected = this.powerups.filter(p => p.collected).length;
    if (collected > 0) {
      this.respawnTimer += deltaTime;
      if (this.respawnTimer >= this.respawnDelay) {
        this.respawnTimer = 0;
        this.respawnCollected();
      }
    }
  }

  respawnCollected() {
    const availableSpawns = this.spawns.filter(spawn => {
      return !this.powerups.some(p =>
        !p.collected &&
        Math.abs(p.x - spawn.x) < 10 &&
        Math.abs(p.y - spawn.y) < 10
      );
    });

    if (availableSpawns.length > 0) {
      const spawn = availableSpawns[Math.floor(Math.random() * availableSpawns.length)];
      const newPowerUp = new PowerUp(spawn.x, spawn.y);
      this.powerups.push(newPowerUp);
    }
  }

  draw(ctx, scale = 1, time = 0) {
    this.powerups.forEach(p => p.draw(ctx, scale, time));
  }

  getActivePowerups() {
    return this.powerups.filter(p => !p.collected);
  }

  checkCollision(player) {
    const result = [];
    this.powerups.forEach(powerup => {
      if (!powerup.collected) {
        const bounds = powerup.getBounds();
        if (
          player.x < bounds.x + bounds.width &&
          player.x + player.width > bounds.x &&
          player.y < bounds.y + bounds.height &&
          player.y + player.height > bounds.y
        ) {
          result.push(powerup.collect());
        }
      }
    });
    return result;
  }
}
