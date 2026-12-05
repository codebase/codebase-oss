/**
 * Ambient declaration for the vendored engine (vendor/kaplay.js), which is
 * loaded as a classic script and exposes globals. The engine surface is
 * typed as `any` on purpose — game code stays `// @ts-check`ed for its own
 * logic while engine calls pass through untyped.
 */
interface Window {
  /** KAPLAY engine factory (vendored at vendor/kaplay.js). */
  kaplay: (options?: Record<string, unknown>) => any;
  /** Back-compat alias — same factory as `kaplay`. */
  kaboom: (options?: Record<string, unknown>) => any;
  webkitAudioContext?: typeof AudioContext;
}
