/**
 * Synth SFX with zero audio assets. Every sound is generated with WebAudio
 * oscillators and noise, so the game never depends on .mp3/.wav files (the
 * build agent cannot create them and the preview cannot fetch them). A
 * TypeScript port of the game kit's sfx.js with the same API.
 *
 * The context unlocks on the first user gesture automatically; browsers
 * block audio before a gesture, so call these from input-driven code paths
 * (the first `start()` after a tap is the usual unlock). Every call is
 * best-effort: a beep never crashes the game.
 */

let ctx: AudioContext | null = null;

type AudioWindow = Window & { webkitAudioContext?: typeof AudioContext };

function ac(): AudioContext {
  if (!ctx) {
    const Ctor = window.AudioContext || (window as AudioWindow).webkitAudioContext;
    if (!Ctor) throw new Error("WebAudio unavailable");
    ctx = new Ctor();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

/**
 * Play a short tone sliding from `freq` to `end` Hz over `dur` seconds.
 */
export function tone(freq: number, end: number, dur: number, type: OscillatorType = "square", vol = 0.08): void {
  try {
    const a = ac();
    const osc = a.createOscillator();
    const gain = a.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, a.currentTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(30, end), a.currentTime + dur);
    gain.gain.setValueAtTime(vol, a.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + dur);
    osc.connect(gain).connect(a.destination);
    osc.start();
    osc.stop(a.currentTime + dur);
  } catch {
    /* audio is best-effort */
  }
}

/** Short noise burst (hits, explosions). */
export function noise(dur = 0.15, vol = 0.1): void {
  try {
    const a = ac();
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource();
    const gain = a.createGain();
    gain.gain.value = vol;
    src.buffer = buf;
    src.connect(gain).connect(a.destination);
    src.start();
  } catch {
    /* best-effort */
  }
}

/** Game SFX kit; add game-specific sounds as named methods. */
export const sfx = {
  /** menu → game transition */
  start() { tone(440, 880, 0.12, "square"); },
  /** collecting something good */
  pickup() { tone(660, 1320, 0.09, "sine", 0.1); },
  /** taking damage / dying */
  hit() { noise(0.2, 0.14); tone(220, 55, 0.25, "sawtooth", 0.09); },
  /** generic UI blip */
  blip() { tone(520, 520, 0.05, "square", 0.05); },
  /** a jump or hop */
  jump() { tone(300, 620, 0.1, "triangle", 0.07); },
  /** ascending win jingle */
  win() {
    tone(523, 523, 0.1);
    setTimeout(() => tone(659, 659, 0.1), 100);
    setTimeout(() => tone(784, 1046, 0.2), 200);
  },
};
