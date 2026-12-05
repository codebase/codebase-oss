// Platform class for the platformer game

export class Platform {
  constructor(x, y, width, height) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.color = '#34495E';
    this.highlightColor = '#4a6572';
  }

  draw(ctx, scale = 1) {
    const x = this.x * scale;
    const y = this.y * scale;
    const w = this.width * scale;
    const h = this.height * scale;

    // Main platform body
    ctx.fillStyle = this.color;
    ctx.fillRect(x, y, w, h);

    // Top highlight
    ctx.fillStyle = this.highlightColor;
    ctx.fillRect(x, y, w, Math.max(2 * scale, h * 0.15));

    // Bottom shadow
    ctx.fillStyle = '#1a252f';
    ctx.fillRect(x, y + h - Math.max(2 * scale, h * 0.1), w, Math.max(2 * scale, h * 0.1));

    // Pixel grid pattern
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    const gridSize = 8 * scale;
    for (let gx = x; gx < x + w; gx += gridSize) {
      for (let gy = y; gy < y + h; gy += gridSize) {
        if ((Math.floor(gx / gridSize) + Math.floor(gy / gridSize)) % 2 === 0) {
          ctx.fillRect(gx, gy, gridSize, gridSize);
        }
      }
    }

    // Edge details
    ctx.fillStyle = '#5d7685';
    ctx.fillRect(x, y, 3 * scale, h);
    ctx.fillStyle = '#2c3e50';
    ctx.fillRect(x + w - 3 * scale, y, 3 * scale, h);
  }

  getBounds() {
    return {
      x: this.x,
      y: this.y,
      width: this.width,
      height: this.height
    };
  }
}

export class Obstacle {
  constructor(x, y, width, height) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.color = '#E74C3C';
  }

  draw(ctx, scale = 1) {
    const x = this.x * scale;
    const y = this.y * scale;
    const w = this.width * scale;
    const h = this.height * scale;

    // Spikey obstacle (triangle shape)
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();

    // Inner highlight
    ctx.fillStyle = '#c0392b';
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y + h * 0.3);
    ctx.lineTo(x + w * 0.7, y + h);
    ctx.lineTo(x + w * 0.3, y + h);
    ctx.closePath();
    ctx.fill();

    // Warning glow
    ctx.shadowColor = '#E74C3C';
    ctx.shadowBlur = 10 * scale;
    ctx.fillStyle = 'rgba(231, 76, 60, 0.3)';
    ctx.beginPath();
    ctx.moveTo(x + w / 2, y);
    ctx.lineTo(x + w, y + h);
    ctx.lineTo(x, y + h);
    ctx.closePath();
    ctx.fill();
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
}

export class Level {
  constructor(levelData) {
    this.platforms = [];
    this.obstacles = [];
    this.powerupSpawns = levelData.powerupSpawns || [];

    // Create platforms
    if (levelData.platforms) {
      levelData.platforms.forEach(p => {
        this.platforms.push(new Platform(p.x, p.y, p.width, p.height));
      });
    }

    // Create obstacles
    if (levelData.obstacles) {
      levelData.obstacles.forEach(o => {
        this.obstacles.push(new Obstacle(o.x, o.y, o.width, o.height));
      });
    }
  }

  draw(ctx, scale = 1) {
    this.platforms.forEach(platform => platform.draw(ctx, scale));
    this.obstacles.forEach(obstacle => obstacle.draw(ctx, scale));
  }

  getPlatforms() {
    return this.platforms;
  }

  getObstacles() {
    return this.obstacles;
  }

  getPowerupSpawns() {
    return this.powerupSpawns;
  }
}
