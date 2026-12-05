// @ts-check
/**
 * Shared 3D boot kernel — renderer / scene / camera / lights / clock / loop /
 * shake / teardown. Shared by every zero-build 3D game (arena, runner, space,
 * drive, fps); it imports only "three" because that is all the import map
 * resolves — no addons, no postprocessing.
 *
 * House rules baked in: capped pixel ratio, ONE clamped-dt render loop,
 * hemisphere+sun lighting, explicit sRGB + ACES tone mapping, THREE.Timer (not
 * the deprecated Clock), real GPU teardown.
 *
 * The kernel is deliberately CAMERA-AGNOSTIC: it creates the camera but the
 * GAME drives it each frame via `engine.camera`. Orbit-follow, chase,
 * first-person, or free 6DOF flight are all just game code in main.js — a
 * scaffold is never locked to one camera style or one game.
 */
import * as THREE from 'three';

/**
 * @typedef {Object} Engine
 * @property {any} scene
 * @property {any} camera
 * @property {any} renderer
 * @property {(cb: (dt: number) => void) => void} onFrame
 * @property {() => void} start
 * @property {() => void} stop
 * @property {(intensity?: number) => void} shake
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
  scene.fog = new THREE.Fog(0x0b0b12, 30, 75);

  const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 500);
  camera.position.set(0, 6, 11);
  camera.lookAt(0, 1, -12);

  const hemi = new THREE.HemisphereLight(0x9db9e6, 0x2a2a3a, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(8, 20, 6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 80;
  sun.shadow.camera.left = -20;
  sun.shadow.camera.right = 20;
  sun.shadow.camera.top = 20;
  sun.shadow.camera.bottom = -20;
  sun.shadow.bias = -0.00006;
  scene.add(sun);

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
    renderer.render(scene, camera);
  }

  function onResize() {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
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
      renderer.dispose();
      if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    },
  };
}
