// @ts-check
/**
 * Synth SFX — zero audio assets. Every sound is generated with WebAudio
 * oscillators/noise, so games never depend on .mp3/.wav files (which the
 * build agent cannot create and the preview cannot fetch).
 *
 * The context unlocks on the first user gesture automatically (browsers
 * block audio before a gesture; callers never need to think about it).
 */

/** @type {AudioContext | null} */
let ctx = null;

function ac() {
  if (!ctx) {
    const Ctor = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    ctx = new Ctor();
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

/**
 * Play a short tone.
 * @param {number} freq - start frequency (Hz)
 * @param {number} end - end frequency (Hz) for a pitch slide
 * @param {number} dur - seconds
 * @param {OscillatorType} type
 * @param {number} vol
 */
function tone(freq, end, dur, type = 'square', vol = 0.08) {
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
  } catch { /* audio is best-effort — never crash the game for a beep */ }
}

/** Short noise burst (hits, explosions). @param {number} dur @param {number} vol */
function noise(dur = 0.15, vol = 0.1) {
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
  } catch { /* best-effort */ }
}

/** Game SFX kit — add game-specific sounds here as named methods. */
export const sfx = {
  /** menu → game transition */
  start() { tone(440, 880, 0.12, 'square'); },
  /** collecting something good */
  pickup() { tone(660, 1320, 0.09, 'sine', 0.1); },
  /** taking damage / dying */
  hit() { noise(0.2, 0.14); tone(220, 55, 0.25, 'sawtooth', 0.09); },
  /** generic UI blip */
  blip() { tone(520, 520, 0.05, 'square', 0.05); },
  /** ascending win jingle */
  win() { tone(523, 523, 0.1); setTimeout(() => tone(659, 659, 0.1), 100); setTimeout(() => tone(784, 1046, 0.2), 200); },
};
