// @ts-check
/**
 * Tier-B 3D boot kernel — renderer / scene / camera / lights / loop / shake /
 * optional bloom / teardown. Shared by every Vite-tier 3D scaffold.
 *
 * This is the Tier-A kernel plus the two things a bundler buys you:
 *   - `three/addons/**` imports (postprocessing, controls, loaders)
 *   - a real EffectComposer bloom chain, which is the single biggest visual
 *     upgrade available and is impossible to hand-vendor cleanly.
 *
 * Same house rules as Tier A: capped pixel ratio, ONE clamped-dt loop,
 * explicit sRGB + ACES tone mapping, THREE.Timer (not the deprecated Clock),
 * real GPU teardown. Still deliberately CAMERA-AGNOSTIC — the GAME drives
 * `engine.camera` each frame, so orbit / chase / first-person are all game code.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * @typedef {Object} Engine
 * @property {THREE.Scene} scene
 * @property {THREE.PerspectiveCamera} camera
 * @property {THREE.WebGLRenderer} renderer
 * @property {(cb: (dt: number) => void) => void} onFrame
 * @property {() => void} start
 * @property {() => void} stop
 * @property {(intensity?: number) => void} shake
 * @property {(strength?: number, radius?: number, threshold?: number) => void} setBloom
 * @property {() => void} dispose
 */

/**
 * @param {HTMLElement} mount
 * @returns {Engine}
 */
export function createEngine(mount) {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.VSMShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  mount.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0b12);
  scene.fog = new THREE.Fog(0x0b0b12, 30, 90);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 500);
  camera.position.set(0, 8, 14);
  camera.lookAt(0, 0, 0);

  const hemi = new THREE.HemisphereLight(0x9db9e6, 0x2a2a3a, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(8, 20, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 80;
  sun.shadow.camera.left = -25;
  sun.shadow.camera.right = 25;
  sun.shadow.camera.top = 25;
  sun.shadow.camera.bottom = -25;
  sun.shadow.bias = -0.00006;
  scene.add(sun);

  // Bloom chain. Off until setBloom() is called so a game that doesn't want it
  // pays nothing — the composer is only built on first use.
  /** @type {EffectComposer | null} */
  let composer = null;
  /** @type {UnrealBloomPass | null} */
  let bloomPass = null;

  const timer = new THREE.Timer();
  /** @type {Array<(dt: number) => void>} */
  const frameCbs = [];
  let shakeAmt = 0;
  const shakeOffset = new THREE.Vector3();

  function tick() {
    timer.update();
    const dt = Math.min(timer.getDelta(), 1 / 20); // clamp — anti-tunneling
    for (const cb of frameCbs) cb(dt);
    if (shakeAmt > 0.0001) {
      shakeOffset.set(
        (Math.random() * 2 - 1) * shakeAmt,
        (Math.random() * 2 - 1) * shakeAmt,
        (Math.random() * 2 - 1) * shakeAmt,
      );
      camera.position.add(shakeOffset);
      shakeAmt *= Math.exp(-8 * dt);
    }
    if (composer) composer.render();
    else renderer.render(scene, camera);
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    if (composer) composer.setSize(window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', onResize);

  return {
    scene,
    camera,
    renderer,
    onFrame(cb) {
      frameCbs.push(cb);
    },
    start() {
      renderer.setAnimationLoop(tick);
    },
    stop() {
      renderer.setAnimationLoop(null);
    },
    shake(intensity = 0.5) {
      shakeAmt = Math.max(shakeAmt, intensity);
    },
    /**
     * Enable (or retune) the bloom chain. Only emissive/bright pixels above
     * `threshold` glow, so it reads as light rather than as haze.
     * @param {number} [strength]  0 disables. 0.4-0.9 is the useful range.
     * @param {number} [radius]
     * @param {number} [threshold] Luminance floor; raise it if everything glows.
     */
    setBloom(strength = 0.7, radius = 0.5, threshold = 0.75) {
      if (strength <= 0) {
        composer = null;
        bloomPass = null;
        return;
      }
      if (!composer) {
        composer = new EffectComposer(renderer);
        composer.addPass(new RenderPass(scene, camera));
        bloomPass = new UnrealBloomPass(
          new THREE.Vector2(window.innerWidth, window.innerHeight),
          strength, radius, threshold,
        );
        composer.addPass(bloomPass);
        composer.addPass(new OutputPass());
        composer.setSize(window.innerWidth, window.innerHeight);
      }
      if (bloomPass) {
        bloomPass.strength = strength;
        bloomPass.radius = radius;
        bloomPass.threshold = threshold;
      }
    },
    dispose() {
      renderer.setAnimationLoop(null);
      window.removeEventListener('resize', onResize);
      scene.traverse((/** @type {any} */ obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) m.dispose();
        }
      });
      if (composer) composer.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode) {
        renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
    },
  };
}
