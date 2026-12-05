// @ts-check
/**
 * The terrain material — the single most important file for how this looks.
 *
 * It is a `MeshStandardMaterial` with shader injections rather than a raw
 * `ShaderMaterial`, deliberately: that keeps three.js's real PBR lighting,
 * shadow cascades, fog and tonemapping, and only adds what stock PBR cannot do.
 * Rewriting it as a ShaderMaterial means reimplementing shadows, and that is how
 * scenes end up looking flat.
 *
 * FOUR TECHNIQUES CARRY THE IMAGE. If you remove one, you can see which:
 *
 * 1. MULTI-SCALE DETAIL NORMALS. Three procedural normal layers at ~8 m, ~1.2 m
 *    and ~0.15 m, blended by distance so each one is only ever applied where it
 *    is actually resolvable. This is what makes a surface read as *material*
 *    instead of as a coloured polygon, and it is the difference people mean when
 *    they call a render "geometric".
 *
 * 2. TRIPLANAR PROJECTION ON SLOPES. Detail mapped by world XZ smears into
 *    vertical stripes on anything steep. Blending in XY/ZY projections by the
 *    normal removes the stretching, which is why cliffs stop looking painted.
 *
 * 3. WRAPPED DIFFUSE + BACK-SCATTER (fake subsurface). Snow is translucent, so
 *    shadowed and grazing areas should glow faintly blue-white rather than going
 *    flat dark. This term does more for "reads as snow" than anything else here.
 *    The rule that matters: SHADOWS MUST BE BLUE, NOT GREY. A grey shadow on a
 *    white surface reads as dirty concrete.
 *
 * 4. HEIGHT-FALLOFF AERIAL PERSPECTIVE. Distance compresses contrast and shifts
 *    toward the sky colour. Without it every ridge has the same contrast as the
 *    ground at your feet and the scene has no depth.
 *
 * Every constant below is a value tuned by looking at the screen. The overlay
 * exposes the ones worth pushing. If something looks wrong, change a number and
 * look — that loop is the actual work.
 */
import * as THREE from 'three';

/** Live-tunable shading parameters, surfaced by the overlay. */
export const SHADING = {
  /** Depth of the fake subsurface term. 0 kills it — try that once to see. */
  sssStrength: 0.34,
  /** Colour light takes on after scattering through snow. Keep it BLUE. */
  sssTint: new THREE.Color(0x6f9fd8),
  /** Detail normal intensity per scale: coarse, mid, fine. */
  detailStrength: new THREE.Vector3(0.5, 0.75, 0.9),
  /** Grazing-angle sparkle. Subtle: if it looks like glitter, halve it twice. */
  glint: 0.35,
  /** How fast contrast compresses with distance. */
  aerialDensity: 0.0016,
};

/**
 * Procedural normal map. Generated once on a canvas — no asset files, and the
 * scale is chosen rather than inherited from whatever texture was downloaded.
 * @param {number} size
 * @param {number} freq   bumps across the tile
 * @param {number} sharp  ridge sharpness
 */
function makeNormalTexture(size, freq, sharp) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  const img = ctx.createImageData(size, size);

  // Build a height field, then convert to a normal map by central difference.
  const h = new Float32Array(size * size);
  /** @param {number} x @param {number} y */
  const hash = (x, y) => {
    let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  /** @param {number} x @param {number} y */
  const smooth = (x, y) => {
    const ix = Math.floor(x); const iy = Math.floor(y);
    const fx = x - ix; const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx); const v = fy * fy * (3 - 2 * fy);
    // Wrap the lattice so the tile is seamless — a visible seam every few
    // metres is worse than no detail at all.
    /** @param {number} k */
    const w = (k) => ((k % freq) + freq) % freq;
    const a = hash(w(ix), w(iy)); const b = hash(w(ix + 1), w(iy));
    const cc = hash(w(ix), w(iy + 1)); const d = hash(w(ix + 1), w(iy + 1));
    return (a * (1 - u) + b * u) * (1 - v) + (cc * (1 - u) + d * u) * v;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * freq;
      const v = (y / size) * freq;
      let s = 0; let amp = 1; let norm = 0; let f = 1;
      for (let o = 0; o < 4; o++) {
        s += smooth(u * f, v * f) * amp;
        norm += amp; amp *= 0.5; f *= 2;
      }
      s /= norm;
      // Ridge fold: grain should have crests, not blobs.
      h[y * size + x] = Math.pow(1 - Math.abs(s * 2 - 1), sharp);
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const l = h[y * size + ((x - 1 + size) % size)];
      const r = h[y * size + ((x + 1) % size)];
      const d = h[((y - 1 + size) % size) * size + x];
      const up = h[((y + 1) % size) * size + x];
      const nx = (l - r) * 2;
      const ny = (d - up) * 2;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      img.data[i] = ((nx / len) * 0.5 + 0.5) * 255;
      img.data[i + 1] = ((ny / len) * 0.5 + 0.5) * 255;
      img.data[i + 2] = ((nz / len) * 0.5 + 0.5) * 255;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace; // normal data is NOT colour
  tex.anisotropy = 4;
  return tex;
}

/**
 * @param {{ fogColor: THREE.Color }} opts
 */
export function createTerrainMaterial({ fogColor }) {
  const coarse = makeNormalTexture(256, 6, 1.4);
  const mid = makeNormalTexture(256, 10, 1.8);
  const fine = makeNormalTexture(256, 18, 2.4);

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.82,
    metalness: 0.0,
    // Scene fog OFF for the terrain: the aerial-perspective term below replaces
    // it with a height-aware version. Leaving both on fogs the surface twice and
    // the whole image washes toward the horizon colour within a few metres.
    fog: false,
  });

  const uniforms = {
    uCoarse: { value: coarse },
    uMid: { value: mid },
    uFine: { value: fine },
    uDetailScale: { value: new THREE.Vector3(1 / 8, 1 / 1.2, 1 / 0.15) },
    uDetailStrength: { value: SHADING.detailStrength },
    uSSS: { value: SHADING.sssStrength },
    uSSSTint: { value: SHADING.sssTint },
    uGlint: { value: SHADING.glint },
    uAerial: { value: SHADING.aerialDensity },
    uFogColor: { value: fogColor },
    uSunDir: { value: new THREE.Vector3(0.4, 0.35, 0.6).normalize() },
    uSunColor: { value: new THREE.Color(0xffd9a8) },
  };

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    // ---- vertex: hand world position and view distance to the fragment stage
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorld;
varying float vViewDist;`)
      .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
  vec4 wp = modelMatrix * vec4(transformed, 1.0);
  vWorld = wp.xyz;
  vViewDist = length(cameraPosition - wp.xyz);`);

    // ---- fragment
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWorld;
varying float vViewDist;
uniform sampler2D uCoarse;
uniform sampler2D uMid;
uniform sampler2D uFine;
uniform vec3 uDetailScale;
uniform vec3 uDetailStrength;
uniform float uSSS;
uniform vec3 uSSSTint;
uniform float uGlint;
uniform float uAerial;
uniform vec3 uFogColor;
uniform vec3 uSunDir;
uniform vec3 uSunColor;

// Technique 2: sample a tiling map by all three world planes and blend by the
// normal, so steep faces do not show stretched vertical smearing.
vec3 triplanarNormal(sampler2D map, float scale, vec3 wpos, vec3 n) {
  vec3 blend = pow(abs(n), vec3(4.0));
  blend /= (blend.x + blend.y + blend.z);
  vec3 xz = texture2D(map, wpos.xz * scale).xyz * 2.0 - 1.0;
  vec3 xy = texture2D(map, wpos.xy * scale).xyz * 2.0 - 1.0;
  vec3 zy = texture2D(map, wpos.zy * scale).xyz * 2.0 - 1.0;
  // Reorient each projection so its tangent frame matches the world plane.
  return normalize(
      vec3(xz.x, xz.z, xz.y) * blend.y
    + vec3(xy.x, xy.y, xy.z) * blend.z
    + vec3(zy.z, zy.y, zy.x) * blend.x);
}`)

      // Technique 1 + 2: perturb the shading normal before lighting runs.
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
  {
    // Fade each scale out once it is finer than a pixel — keeping it costs
    // performance and produces shimmer, not detail.
    float fCoarse = 1.0 - smoothstep(140.0, 420.0, vViewDist);
    float fMid    = 1.0 - smoothstep(28.0, 110.0, vViewDist);
    float fFine   = 1.0 - smoothstep(5.0, 26.0, vViewDist);
    // Keep only the LATERAL part of each layer. Every layer's up-component is
    // ~1.0, so summing whole vectors buries the sideways tilt that actually
    // reads as grain under a large vertical term that does nothing.
    vec3 c0 = triplanarNormal(uCoarse, uDetailScale.x, vWorld, normal);
    vec3 c1 = triplanarNormal(uMid,    uDetailScale.y, vWorld, normal);
    vec3 c2 = triplanarNormal(uFine,   uDetailScale.z, vWorld, normal);
    vec2 slope = vec2(0.0);
    slope += vec2(c0.x, c0.z) * uDetailStrength.x * fCoarse;
    slope += vec2(c1.x, c1.z) * uDetailStrength.y * fMid;
    slope += vec2(c2.x, c2.z) * uDetailStrength.z * fFine;
    // Perturb, never replace: the geometric normal must still win or the
    // landform stops reading as landform.
    normal = normalize(normal + vec3(slope.x, 0.0, slope.y) * 2.4);
  }`)

      // Techniques 3 + 4, after direct lighting is resolved.
      .replace('#include <dithering_fragment>', `
  {
    vec3 V = normalize(cameraPosition - vWorld);
    vec3 L = normalize(uSunDir);
    vec3 N = normalize(normal);

    // --- Technique 3: wrapped diffuse + back-scatter (fake subsurface).
    // wrap pushes the terminator past 90 degrees, so the surface stays lit as
    // it curves away instead of dropping to black.
    float wrap = clamp((dot(N, L) + 0.55) / 1.55, 0.0, 1.0);
    // Light that entered the surface and came back out toward the viewer.
    float back = pow(clamp(dot(-V, L) * 0.5 + 0.5, 0.0, 1.0), 3.0);
    vec3 scatter = uSSSTint * uSunColor * (wrap * 0.55 + back * 0.75) * uSSS;
    // Multiply by albedo so it tints the surface rather than washing it out.
    gl_FragColor.rgb += scatter * diffuseColor.rgb;

    // --- grazing-angle sparkle. Gated on a narrow lobe AND a low view angle,
    // from a stable world-space hash so glints do not crawl when the camera
    // moves. Uncapped, this reads as glitter — keep it near invisible.
    float graze = pow(1.0 - clamp(dot(N, V), 0.0, 1.0), 4.0);
    vec3 hp = floor(vWorld * 220.0);
    float h = fract(sin(dot(hp, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float spec = pow(clamp(dot(reflect(-L, N), V), 0.0, 1.0), 220.0);
    gl_FragColor.rgb += uSunColor * step(0.985, h) * spec * graze * uGlint * 40.0;

    // --- Technique 4: height-falloff aerial perspective. Denser low down,
    // thinner up high, so ridges separate from the valleys behind them.
    float heightFade = exp(-max(vWorld.y, 0.0) * 0.018);
    float aerial = 1.0 - exp(-vViewDist * uAerial * heightFade);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uFogColor, clamp(aerial, 0.0, 0.92));
  }
#include <dithering_fragment>`);
  };

  return {
    material,
    uniforms,
    /** Push SHADING (and the sun) into the live shader. */
    /** @param {THREE.Vector3} [sunDir] @param {THREE.Color} [sunColor] */
    sync(sunDir, sunColor) {
      uniforms.uSSS.value = SHADING.sssStrength;
      uniforms.uSSSTint.value = SHADING.sssTint;
      uniforms.uDetailStrength.value = SHADING.detailStrength;
      uniforms.uGlint.value = SHADING.glint;
      uniforms.uAerial.value = SHADING.aerialDensity;
      if (sunDir) uniforms.uSunDir.value.copy(sunDir);
      if (sunColor) uniforms.uSunColor.value.copy(sunColor);
    },
    dispose() {
      coarse.dispose(); mid.dispose(); fine.dispose(); material.dispose();
    },
  };
}
