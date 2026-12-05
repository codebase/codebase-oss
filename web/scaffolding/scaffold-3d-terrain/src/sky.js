// @ts-check
/**
 * Sky, sun and fog — set up as ONE system, because they only work together.
 *
 * The rule that carries this file: WARM SUN, COOL SHADOW. A low warm sun with a
 * strongly blue-shifted ambient is what makes a white surface read as snow. Make
 * the ambient neutral grey and the same geometry reads as concrete, no matter how
 * good the terrain shader is.
 *
 * The fog colour MUST match the sky at the horizon. If it does not, distant
 * terrain fades toward a colour that is not behind it and the horizon shows a
 * visible band — the single most common way a procedural outdoor scene gives
 * itself away.
 */
import * as THREE from 'three';

export const SKYSET = {
  /** Sun elevation, radians above horizon. Low is flattering: long shadows. */
  sunElevation: 0.19,
  /** Sun bearing, radians. */
  sunAzimuth: 2.2,
  /** Fog/aerial density multiplier, also pushed into the terrain material. */
  fogDensity: 0.0022,
  exposure: 0.82,
};

const SUN_WARM = new THREE.Color(0xffd2a1);
const SKY_TOP = new THREE.Color(0x3f6ea8);
const SKY_HORIZON = new THREE.Color(0xc4d6ea);
const GROUND_BOUNCE = new THREE.Color(0x9fb4cc);

/**
 * A gradient dome. Cheaper and far more controllable than an HDRI, and it means
 * the fog colour can be read directly off the horizon band.
 */
function createSkyDome() {
  const geo = new THREE.SphereGeometry(1, 32, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTop: { value: SKY_TOP },
      uHorizon: { value: SKY_HORIZON },
      uSunDir: { value: new THREE.Vector3() },
      uSunColor: { value: SUN_WARM },
    },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() {
        vDir = position;
        // Translate only: the dome rides with the camera so it never clips.
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      varying vec3 vDir;
      uniform vec3 uTop;
      uniform vec3 uHorizon;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      void main() {
        vec3 d = normalize(vDir);
        // pow biases the gradient toward the horizon, which is where the eye is.
        float h = pow(clamp(d.y * 0.5 + 0.5, 0.0, 1.0), 0.75);
        vec3 col = mix(uHorizon, uTop, h);
        // Broad forward scatter around the sun, plus a tight disc. Both are
        // needed: the halo is what sells low sun, the disc alone looks pasted on.
        float sd = clamp(dot(d, normalize(uSunDir)), 0.0, 1.0);
        col += uSunColor * pow(sd, 8.0) * 0.35;
        col += uSunColor * pow(sd, 900.0) * 3.0;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.setScalar(4000);
  mesh.frustumCulled = false;
  return { mesh, mat };
}

/**
 * @param {THREE.Scene} scene
 * @param {THREE.WebGLRenderer} renderer
 * @param {number} reach  terrain radius, used to size fog and shadows
 */
export function createSky(scene, renderer, reach) {
  const fogColor = SKY_HORIZON.clone();
  scene.background = fogColor.clone();
  // Exponential fog, not linear: linear fog has a visible start plane.
  scene.fog = new THREE.FogExp2(fogColor.getHex(), SKYSET.fogDensity);

  const { mesh: dome, mat: domeMat } = createSkyDome();
  scene.add(dome);

  const sun = new THREE.DirectionalLight(SUN_WARM, 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // Tight ortho box around the player. A box sized to the whole terrain wastes
  // the entire shadow map on distant geometry and softens near shadows to mush.
  const half = 70;
  sun.shadow.camera.left = -half;
  sun.shadow.camera.right = half;
  sun.shadow.camera.top = half;
  sun.shadow.camera.bottom = -half;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 400;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.6;
  scene.add(sun);
  scene.add(sun.target);

  // COOL AMBIENT. This is the half of the contrast that makes snow look cold.
  const hemi = new THREE.HemisphereLight(SKY_TOP.getHex(), GROUND_BOUNCE.getHex(), 0.5);
  scene.add(hemi);

  const sunDir = new THREE.Vector3();

  function applySunDirection() {
    const e = SKYSET.sunElevation;
    const a = SKYSET.sunAzimuth;
    sunDir.set(Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)).normalize();
    domeMat.uniforms.uSunDir.value.copy(sunDir);
  }
  applySunDirection();

  return {
    sun,
    hemi,
    sunDir,
    sunColor: SUN_WARM,
    fogColor,

    /** Keep the sky, sun rig and fog following the camera. @param {THREE.Camera} camera */
    update(camera) {
      dome.position.copy(camera.position);
      applySunDirection();
      renderer.toneMappingExposure = SKYSET.exposure;
      /** @type {THREE.FogExp2} */ (scene.fog).density = SKYSET.fogDensity;
      // Park the shadow camera ahead of the viewer so its budget covers what is
      // on screen rather than what is behind.
      const t = sun.target.position;
      t.set(camera.position.x, 0, camera.position.z);
      sun.position.copy(t).addScaledVector(sunDir, 180);
    },

    dispose() {
      dome.geometry.dispose();
      domeMat.dispose();
    },
  };
}
