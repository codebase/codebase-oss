// Lightweight WebAudio "ding" so the extension doesn't ship a binary asset.
// Service worker context has no AudioContext, so callers should run this
// from a popup/sidepanel document context.

import { getSettings } from './storage';

let ctx: AudioContext | null = null;
let lastPlayed = 0;

export async function ding(): Promise<void> {
  const s = await getSettings();
  if (!s.sound) return;
  // Throttle so a flood of polled messages can't loop on us.
  const now = Date.now();
  if (now - lastPlayed < 1500) return;
  lastPlayed = now;

  try {
    if (!ctx) ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.22);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // User-gesture autoplay policy may block this — silent failure is fine.
  }
}
