# Procedural Art Cookbook (Three.js, zero binary assets)

> **Read this before you decide what the game looks like.**
>
> "No binary assets" is a rule about **files**, not about **fidelity**. You cannot ship
> a `.png` or a `.glb` — the preview sandbox cannot fetch them. You *can* generate
> geometry, textures, gradients, and normal detail in code, and there is no limit on
> how good that is allowed to look.
>
> A game made of grey boxes and spheres is not "following the constraint". It is
> skipping this file.

---

## 0. The one rule that actually binds

| Forbidden | Use instead |
|---|---|
| `TextureLoader('rock.png')`, `GLTFLoader(...)`, any URL | `CanvasTexture` (§4), composed geometry (§1–3) |
| A CDN `<script>` or `import` from a URL | the vendored `three` import-map entry |
| `.mp3` / `.wav` | `src/sfx.js` WebAudio synth |

Everything else is yours. Emissive materials, custom shaders, 400-vertex hand-built
meshes, animated procedural textures — all legal, all zero-byte.

---

## 1. Silhouette first: compose, don't settle

The single biggest quality jump is **stop using one primitive per entity.** A ship is
not a cone. A ship is 6 primitives in a `THREE.Group`, and it reads as a ship from any
angle. Build the silhouette, then the details.

```js
/** A fighter: fuselage + nose + swept wings + twin engines. ~7 draw calls, no assets. */
function makeFighter(hull = 0x8fd3ff, accent = 0xff4d6d) {
  const g = new THREE.Group();
  const body = new THREE.MeshStandardMaterial({ color: hull, roughness: 0.35, metalness: 0.6 });
  const trim = new THREE.MeshStandardMaterial({ color: accent, roughness: 0.5, metalness: 0.2 });

  const fuselage = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 1.1, 4, 12), body);
  fuselage.rotation.x = Math.PI / 2;
  g.add(fuselage);

  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 12), body);
  nose.rotation.x = -Math.PI / 2;
  nose.position.z = -0.85;
  g.add(nose);

  for (const side of [-1, 1]) {
    // A wing is a squashed box, swept back and rolled — never an axis-aligned slab.
    const wing = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.05, 0.45), trim);
    wing.position.set(side * 0.55, -0.02, 0.15);
    wing.rotation.y = side * -0.35;
    wing.rotation.z = side * 0.12;
    g.add(wing);

    const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.5, 10), body);
    engine.rotation.x = Math.PI / 2;
    engine.position.set(side * 0.34, -0.06, 0.5);
    g.add(engine);
  }

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.17, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x0b1626, roughness: 0.1, metalness: 0.9 }),
  );
  canopy.position.set(0, 0.16, -0.25);
  g.add(canopy);
  return g;
}
```

The same recipe makes anything: **a tree** = trunk cylinder + 3 rotated icosahedra;
**a car** = box body + wedge cabin + 4 rotated cylinders + emissive light quads;
**a robot** = capsule torso + box limbs + sphere joints; **a building** = 2–3 stacked,
slightly rotated boxes + an extruded roof.

**Silhouette test:** set every material to flat black and look at it. If you cannot
tell what it is, the shape is wrong — adding colour will not save it.

---

## 2. Curved and organic forms

### `LatheGeometry` — anything with an axis of revolution
Rockets, vases, towers, domes, mushrooms, chess pieces, turrets. Points are
`Vector2(radius, height)`.

```js
const profile = [
  new THREE.Vector2(0.00, 0.0), new THREE.Vector2(0.28, 0.05),
  new THREE.Vector2(0.34, 0.35), new THREE.Vector2(0.22, 0.9),
  new THREE.Vector2(0.26, 1.0), new THREE.Vector2(0.00, 1.25),
];
const rocket = new THREE.Mesh(new THREE.LatheGeometry(profile, 24), body);
```

### `ExtrudeGeometry` — 2D silhouette → beveled 3D solid
Logos, crystals, letters, low-poly characters, terrain blocks. The **bevel is what
makes it look designed** rather than stamped.

```js
const shape = new THREE.Shape();
shape.moveTo(0, 0.6); shape.lineTo(0.35, 0.1);
shape.lineTo(0.15, -0.5); shape.lineTo(-0.15, -0.5);
shape.lineTo(-0.35, 0.1); shape.closePath();

const gem = new THREE.Mesh(
  new THREE.ExtrudeGeometry(shape, {
    depth: 0.18, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2,
  }),
  new THREE.MeshStandardMaterial({ color: 0xffcc55, roughness: 0.15, metalness: 0.9,
    emissive: 0x915d00, emissiveIntensity: 0.5 }),
);
```

### `TubeGeometry` + a curve — anything that snakes
Race tracks, cables, tentacles, vines, lasers that arc, pipework.

```js
const curve = new THREE.CatmullRomCurve3([
  new THREE.Vector3(-6, 0, 0), new THREE.Vector3(-2, 1.5, -4),
  new THREE.Vector3(3, 0.5, -2), new THREE.Vector3(6, 0, 3),
]);
const track = new THREE.Mesh(new THREE.TubeGeometry(curve, 120, 0.35, 12, false), body);
// curve.getPointAt(t) / getTangentAt(t) also drive movement ALONG the track.
```

---

## 3. Terrain and hand-built geometry

Displace a plane's vertices with cheap value noise, then **always**
`computeVertexNormals()` — skipping it is why hand-built terrain looks flat and wrong.

```js
/** Deterministic pseudo-noise — no dependency, stable across reloads. */
function noise2(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function makeTerrain(size = 60, seg = 96, amp = 3) {
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colour = new THREE.Color();
  const colours = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = (Math.sin(x * 0.15) * Math.cos(z * 0.12)) * amp
            + noise2(Math.floor(x), Math.floor(z)) * amp * 0.25;
    pos.setY(i, h);
    // Vertex colours give you height banding with ZERO texture cost.
    colour.setHSL(0.32 - h * 0.02, 0.45, 0.28 + h * 0.05);
    colours.push(colour.r, colour.g, colour.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, flatShading: true,
  }));
}
```

`flatShading: true` is the cheapest way to get a deliberate low-poly art style rather
than an accidental one.

---

## 4. Procedural textures — `CanvasTexture`

This is the biggest unlock in the file. A 2D canvas is not a binary asset, so you can
paint any texture at runtime: grids, stripes, rust, stars, noise, panel lines, road
markings, brick, camo, gradients, even text.

```js
/**
 * @param {number} size
 * @param {(ctx: CanvasRenderingContext2D, s: number) => void} draw
 * @returns {THREE.CanvasTexture}
 */
function paintTexture(size, draw) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  draw(ctx, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;   // REQUIRED — omit and colours wash out
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

// Scuffed hull plating.
const plating = paintTexture(256, (ctx, s) => {
  ctx.fillStyle = '#2b3a4a'; ctx.fillRect(0, 0, s, s);
  ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 2;
  for (let i = 0; i <= s; i += 32) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, s);
    ctx.moveTo(0, i); ctx.lineTo(s, i); ctx.stroke();
  }
  for (let i = 0; i < 900; i++) {            // grime speckle
    ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.06})`;
    ctx.fillRect(Math.random() * s, Math.random() * s, 2, 2);
  }
});
plating.repeat.set(3, 3);
const hullMat = new THREE.MeshStandardMaterial({ map: plating, roughness: 0.7, metalness: 0.4 });
```

Other high-value uses:
- **Road/track**: dark asphalt + dashed centre line, `repeat.y` scaled to length; scroll
  `tex.offset.y += speed * dt` for motion with no geometry work.
- **Glow sprite** for particles: radial gradient white→transparent on a `SpriteMaterial`
  or `PointsMaterial` (`map`, `transparent: true`, `blending: THREE.AdditiveBlending`).
- **Emissive mask**: paint windows as bright rectangles, feed the same canvas to
  `emissiveMap` — a city block lights up for free.
- **Skybox gradient**: paint a vertical gradient, put it on a big inverted sphere with
  `side: THREE.BackSide`.

Build every texture **once at boot** and reuse it. Painting a canvas inside `onFrame`
will stall the frame.

---

## 5. Materials and light do most of the work

Identical geometry looks amateur or expensive depending entirely on this section.

```js
// Hero / interactive object — crisp, reflective, self-lit accents.
new THREE.MeshStandardMaterial({ color, roughness: 0.25, metalness: 0.8,
  emissive: accent, emissiveIntensity: 0.6 });

// Environment / bulk — matte, absorbs light, recedes.
new THREE.MeshStandardMaterial({ color, roughness: 0.95, metalness: 0.0 });

// Glass, cockpit, ice, car paint.
new THREE.MeshPhysicalMaterial({ color, roughness: 0.05, metalness: 0.0,
  transmission: 0.9, thickness: 0.5, clearcoat: 1 });
```

**Lighting recipe that always works** (the kernel gives you a key + ambient; add these):

```js
// Rim/back light — separates objects from the background. The highest-value light.
const rim = new THREE.DirectionalLight(0x88bbff, 1.4);
rim.position.set(-4, 2, -6);
engine.scene.add(rim);

// Hemisphere fill — sky colour above, ground bounce below. Kills dead black shadows.
engine.scene.add(new THREE.HemisphereLight(0x9fd8ff, 0x1b2430, 0.6));

// Fog MUST match the background colour or you get a visible grey wall.
engine.scene.fog = new THREE.Fog(0x070b14, 18, 90);
engine.scene.background = new THREE.Color(0x070b14);
```

Cheap wins: `emissive` + additive-blended sprite behind it fakes a bloom glow with no
post-processing. A single `PointLight` parented to the player sells motion through a
dark level.

---

## 6. Density without cost — `InstancedMesh`

One draw call for thousands of objects. Use it for asteroid fields, crowds, grass,
trees, debris, city blocks, traffic.

```js
const rocks = new THREE.InstancedMesh(
  new THREE.IcosahedronGeometry(1, 0), rockMat, 400,
);
const m = new THREE.Matrix4(), q = new THREE.Quaternion(),
      p = new THREE.Vector3(), s = new THREE.Vector3();
for (let i = 0; i < rocks.count; i++) {
  p.set((Math.random() - 0.5) * 120, (Math.random() - 0.5) * 40, -Math.random() * 300);
  q.setFromEuler(new THREE.Euler(Math.random() * 6, Math.random() * 6, Math.random() * 6));
  const k = 0.4 + Math.random() * 1.6;
  rocks.setMatrixAt(i, m.compose(p, q, s.set(k, k, k)));
}
rocks.instanceMatrix.needsUpdate = true;
```

Per-instance tint: `rocks.setColorAt(i, colour)` then `rocks.instanceColor.needsUpdate = true`.

---

## 7. Choosing a palette (there is no mandated one)

The reference game's colours belong to the reference game. Pick a palette that fits
**this** game, then apply the rules that actually matter:

1. **One dark base + 2–3 saturated accents.** More than four accents reads as noise.
2. **Lock colour to ROLE, not to taste.** Player, hazard, and reward must never share a
   hue — whichever hues you pick. A player who cannot tell a pickup from a mine at a
   glance will lose unfairly, and that reads as a bug.
3. **Only interactive things glow.** Reserve `emissive` for what the player can touch,
   shoot, or collect. If the scenery glows too, nothing does.
4. **Background and fog share a colour.** Always.
5. **Separate values before adding bloom.** Bright themes still need a midtone
   environment or dark silhouettes. A near-white background plus near-white floor and
   walls becomes an unreadable white field after lighting and post-processing.

Try `new THREE.Color().setHSL(h, s, l)` and vary `h` across a small range for a
harmonious family of related objects.

---

## 8. Budget

Static targets for a smooth 60fps on a mid-range laptop and a modern phone:

| Metric | Target | Notes |
|---|---|---|
| Draw calls | < 150 | Instance anything repeated more than ~20 times |
| Triangles | < 250k | `IcosahedronGeometry(r, 0)` = 20 tris; sphere(32,16) = 960 |
| Lights with shadows | 1 | Shadow maps are the most common frame-rate cliff |
| Canvas textures | build at boot | never inside `onFrame` |
| Materials | share instances | one material reused across 50 meshes, not 50 materials |

Geometry and materials created per-frame are the #1 cause of a game that starts smooth
and degrades. Build once, pool, reuse — see `RULES.md`.
