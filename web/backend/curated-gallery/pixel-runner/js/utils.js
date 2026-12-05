// Utility functions for the platformer game

export function aabbCollision(rect1, rect2) {
  return (
    rect1.x < rect2.x + rect2.width &&
    rect1.x + rect1.width > rect2.x &&
    rect1.y < rect2.y + rect2.height &&
    rect1.y + rect1.height > rect2.y
  );
}

export function randomRange(min, max) {
  return Math.random() * (max - min) + min;
}

export function randomInt(min, max) {
  return Math.floor(randomRange(min, max + 1));
}

export function lerp(start, end, t) {
  return start + (end - start) * t;
}

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function easeOutQuad(t) {
  return t * (2 - t);
}

export function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export class AudioManager {
  constructor() {
    this.context = null;
    this.sounds = {};
  }

  init() {
    this.context = new (window.AudioContext || window.webkitAudioContext)();
  }

  playTone(frequency, duration, type = 'square', volume = 0.1) {
    if (!this.context) return;

    const oscillator = this.context.createOscillator();
    const gainNode = this.context.createGain();

    oscillator.connect(gainNode);
    gainNode.connect(this.context.destination);

    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, this.context.currentTime);

    gainNode.gain.setValueAtTime(volume, this.context.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.001, this.context.currentTime + duration);

    oscillator.start(this.context.currentTime);
    oscillator.stop(this.context.currentTime + duration);
  }

  playJump() {
    this.playTone(220, 0.15, 'square', 0.08);
    setTimeout(() => this.playTone(330, 0.1, 'square', 0.06), 50);
  }

  playPowerUp() {
    this.playTone(440, 0.1, 'sine', 0.1);
    setTimeout(() => this.playTone(554, 0.1, 'sine', 0.1), 80);
    setTimeout(() => this.playTone(659, 0.15, 'sine', 0.1), 160);
  }

  playGameOver() {
    this.playTone(330, 0.2, 'sawtooth', 0.1);
    setTimeout(() => this.playTone(277, 0.2, 'sawtooth', 0.1), 150);
    setTimeout(() => this.playTone(220, 0.4, 'sawtooth', 0.1), 300);
  }

  playCollect() {
    this.playTone(880, 0.08, 'sine', 0.06);
    setTimeout(() => this.playTone(1100, 0.1, 'sine', 0.05), 60);
  }
}
