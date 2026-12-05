// @ts-check
/**
 * Fixed-timestep rigid-body world (cannon-es) with mesh↔body syncing.
 * Shared by every physics-enabled Vite-tier scaffold.
 *
 * WHY A FIXED STEP: a physics engine advanced by the raw frame delta is
 * non-deterministic — the same input feels different at 60fps and 144fps, and a
 * long frame lets fast bodies tunnel straight through thin walls. We accumulate
 * real time and consume it in constant 1/60 slices, which is the single most
 * important correctness rule in this file. Never call `world.step(dt)` with a
 * variable dt from the render loop.
 *
 * WHY THE `spawn*` HELPERS EXIST — read this before adding anything to a scene.
 * A physics game keeps two parallel worlds: what you SEE (three.js meshes) and
 * what you COLLIDE with (cannon bodies). Declaring size and position separately
 * in each is the source of almost every bug these games actually ship with:
 *
 *   - a mesh added with no body            → the player walks straight through it
 *   - a collider smaller than its mesh     → you clip into walls and floors
 *   - a floor widened visually, not phys.  → ground that looks solid but is void,
 *                                            and the player falls out of the world
 *
 * `spawnBox`/`spawnSphere` build both from ONE declaration and link them, so the
 * two can never drift. Prefer them. The raw `boxBody`/`sphereBody` builders are
 * still exported for cases that genuinely need a hand-built shape, and
 * `physics.decorate(mesh)` marks a mesh as deliberately collision-free so the
 * unlinked-mesh audit stays quiet about it.
 */
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

/** Physics advances in constant slices of this length, independent of framerate. */
export const FIXED_STEP = 1 / 60;
/** Ceiling on catch-up slices per frame, so a stalled tab cannot spiral. */
const MAX_SUB_STEPS = 5;

/**
 * @typedef {Object} SpawnResult
 * @property {THREE.Mesh} mesh
 * @property {CANNON.Body} body
 */

/**
 * @param {{ gravity?: number, scene?: THREE.Scene }} [opts]
 */
export function createPhysics({ gravity = -19.6, scene } = {}) {
  // Heavier-than-real gravity is an arcade convention: real 9.82 makes jumps
  // and falls feel floaty on a game-sized scale. Tune it per game.
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, gravity, 0) });
  // SAP broadphase costs nothing here and scales far better than the naive
  // O(n²) default once a scene has more than a few dozen bodies.
  world.broadphase = new CANNON.SAPBroadphase(world);
  world.allowSleep = true; // settled crates stop consuming CPU

  const groundMaterial = new CANNON.Material('ground');
  const bodyMaterial = new CANNON.Material('body');
  world.defaultContactMaterial.friction = 0.3;
  world.defaultContactMaterial.restitution = 0.1;
  world.addContactMaterial(new CANNON.ContactMaterial(groundMaterial, bodyMaterial, {
    friction: 0.35,
    restitution: 0.25,
  }));
  world.addContactMaterial(new CANNON.ContactMaterial(bodyMaterial, bodyMaterial, {
    friction: 0.25,
    restitution: 0.3,
  }));

  /** @type {Array<{ mesh: THREE.Object3D, body: CANNON.Body }>} */
  let links = [];
  let accumulator = 0;

  /** Meshes explicitly marked as visual-only, so the audit does not flag them. */
  const decorative = new WeakSet();
  /** @type {THREE.LineSegments[]} */
  let debugWires = [];
  let debugOn = false;

  const api = {
    world,
    groundMaterial,
    bodyMaterial,

    /**
     * Register a body and the mesh that should follow it. Static bodies
     * (mass 0) may be linked too — they just never move.
     * @param {THREE.Object3D} mesh @param {CANNON.Body} body
     */
    link(mesh, body) {
      world.addBody(body);
      links.push({ mesh, body });
      return body;
    },

    /** @param {CANNON.Body} body */
    unlink(body) {
      world.removeBody(body);
      links = links.filter((l) => l.body !== body);
    },

    /**
     * Mark a mesh as intentionally collision-free (HUD props, particles,
     * pickups handled by a distance check). Keeps `auditUnlinked` honest —
     * without it every legitimate decoration would be reported as a bug.
     * @template {THREE.Object3D} T @param {T} mesh @returns {T}
     */
    decorate(mesh) {
      decorative.add(mesh);
      return mesh;
    },

    /**
     * Create a box mesh AND its matching collider from one declaration.
     *
     * This is the safe way to add anything solid: the collider is derived from
     * the same numbers as the geometry, so it cannot drift out of alignment.
     * @param {{
     *   size: [number, number, number],
     *   pos?: [number, number, number],
     *   mass?: number,
     *   color?: number,
     *   material?: THREE.Material,
     *   physicsMaterial?: CANNON.Material,
     *   castShadow?: boolean,
     *   receiveShadow?: boolean,
     * }} o
     * @returns {SpawnResult}
     */
    spawnBox(o) {
      const { size, pos = [0, 0, 0], mass = 1, color = 0x9aa4b2 } = o;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(size[0], size[1], size[2]),
        o.material || new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0.1 }),
      );
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.castShadow = o.castShadow ?? mass > 0;
      mesh.receiveShadow = o.receiveShadow ?? true;
      const body = boxBody({
        size,
        mass,
        pos,
        material: o.physicsMaterial || (mass === 0 ? groundMaterial : bodyMaterial),
      });
      if (scene) scene.add(mesh);
      api.link(mesh, body);
      return { mesh, body };
    },

    /**
     * Create a sphere mesh AND its matching collider from one declaration.
     * @param {{
     *   radius: number,
     *   pos?: [number, number, number],
     *   mass?: number,
     *   color?: number,
     *   material?: THREE.Material,
     *   physicsMaterial?: CANNON.Material,
     *   segments?: number,
     * }} o
     * @returns {SpawnResult}
     */
    spawnSphere(o) {
      const { radius, pos = [0, 0, 0], mass = 1, color = 0x6fe3ff, segments = 20 } = o;
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(radius, segments, Math.max(8, segments / 2)),
        o.material || new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.6 }),
      );
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.castShadow = true;
      const body = sphereBody({
        radius,
        mass,
        pos,
        material: o.physicsMaterial || (mass === 0 ? groundMaterial : bodyMaterial),
      });
      if (scene) scene.add(mesh);
      api.link(mesh, body);
      return { mesh, body };
    },

    /**
     * Attach a collider to a mesh you already built, sized from its own bounding
     * box. Use this when the visual is a Group or a composed shape — the
     * collider is measured FROM the mesh, so the two agree by construction.
     * @param {THREE.Object3D} mesh
     * @param {{ mass?: number, physicsMaterial?: CANNON.Material }} [o]
     */
    attachBoxCollider(mesh, o = {}) {
      const { mass = 0 } = o;
      const box = new THREE.Box3().setFromObject(mesh);
      const size = new THREE.Vector3();
      const centre = new THREE.Vector3();
      box.getSize(size);
      box.getCenter(centre);
      const body = boxBody({
        size: [size.x, size.y, size.z],
        mass,
        pos: [centre.x, centre.y, centre.z],
        material: o.physicsMaterial || (mass === 0 ? groundMaterial : bodyMaterial),
      });
      return api.link(mesh, body);
    },

    /**
     * Report meshes that are in the scene but have no collider and were never
     * marked decorative.
     *
     * This is the audit for "I walked through a wall" and "the floor was void".
     * Call it once after building the level; the reference game logs the result.
     * @param {THREE.Object3D} [root]
     * @returns {string[]} names/types of unlinked meshes
     */
    auditUnlinked(root) {
      const target = root || scene;
      if (!target) return [];
      const linked = new Set(links.map((l) => l.mesh));
      /** @type {string[]} */
      const orphans = [];
      target.traverse((obj) => {
        const m = /** @type {THREE.Mesh} */ (obj);
        if (!m.isMesh) return;
        if (decorative.has(m)) return;
        // A child of a linked group moves with its parent — not an orphan.
        for (let p = m; p; p = /** @type {any} */ (p.parent)) if (linked.has(p)) return;
        orphans.push(m.name || m.geometry?.type || 'Mesh');
      });
      return orphans;
    },

    /**
     * Draw a wireframe over every collider.
     *
     * A missing or misaligned collider is invisible until you fall through it.
     * With this on you can SEE the mismatch, which turns the single hardest bug
     * class in a physics game into something you can spot in one glance.
     * @param {boolean} on
     */
    setDebug(on) {
      debugOn = on;
      if (!scene) return;
      for (const w of debugWires) {
        scene.remove(w);
        w.geometry.dispose();
      }
      debugWires = [];
      if (!on) return;
      const mat = new THREE.LineBasicMaterial({ color: 0x00ff88, depthTest: false });
      for (const { body } of links) {
        for (const shape of body.shapes) {
          /** @type {THREE.BufferGeometry | null} */
          let geo = null;
          if (shape instanceof CANNON.Box) {
            const h = shape.halfExtents;
            geo = new THREE.BoxGeometry(h.x * 2, h.y * 2, h.z * 2);
          } else if (shape instanceof CANNON.Sphere) {
            geo = new THREE.SphereGeometry(shape.radius, 12, 8);
          } else if (shape instanceof CANNON.Plane) {
            geo = new THREE.PlaneGeometry(200, 200);
          }
          if (!geo) continue;
          const wire = new THREE.LineSegments(new THREE.EdgesGeometry(geo), mat);
          geo.dispose();
          wire.userData.body = body;
          wire.renderOrder = 999;
          scene.add(wire);
          debugWires.push(wire);
        }
      }
    },

    isDebug() {
      return debugOn;
    },

    /**
     * Advance the simulation and copy transforms onto the meshes.
     * @param {number} dt real seconds since the last frame (already clamped by the kernel)
     */
    step(dt) {
      accumulator += dt;
      let steps = 0;
      while (accumulator >= FIXED_STEP && steps < MAX_SUB_STEPS) {
        world.step(FIXED_STEP);
        accumulator -= FIXED_STEP;
        steps++;
      }
      // Drop any backlog we refused to simulate; keeping it would make the
      // next frames run fast to "catch up", which reads as a speed glitch.
      if (steps === MAX_SUB_STEPS) accumulator = 0;

      for (const { mesh, body } of links) {
        mesh.position.set(body.position.x, body.position.y, body.position.z);
        mesh.quaternion.set(
          body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w,
        );
      }
      if (debugOn) {
        for (const wire of debugWires) {
          const body = wire.userData.body;
          wire.position.set(body.position.x, body.position.y, body.position.z);
          wire.quaternion.set(
            body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w,
          );
        }
      }
    },

    clear() {
      for (const { body } of links) world.removeBody(body);
      links = [];
      accumulator = 0;
      api.setDebug(false);
    },
  };

  return api;
}

/**
 * Box body whose half-extents match a THREE.BoxGeometry of the given size.
 * Prefer `physics.spawnBox()` — it builds the mesh too, so the two cannot drift.
 * @param {{ size: [number, number, number], mass?: number, pos?: [number, number, number], material?: CANNON.Material }} o
 */
export function boxBody({ size, mass = 1, pos = [0, 0, 0], material }) {
  const shape = new CANNON.Box(new CANNON.Vec3(size[0] / 2, size[1] / 2, size[2] / 2));
  return new CANNON.Body({ mass, shape, position: new CANNON.Vec3(...pos), material });
}

/**
 * Prefer `physics.spawnSphere()`.
 * @param {{ radius: number, mass?: number, pos?: [number, number, number], material?: CANNON.Material }} o
 */
export function sphereBody({ radius, mass = 1, pos = [0, 0, 0], material }) {
  return new CANNON.Body({
    mass,
    shape: new CANNON.Sphere(radius),
    position: new CANNON.Vec3(...pos),
    material,
    // Without damping a sphere rolls forever on a flat plane, which feels
    // like ice rather than like a ball.
    linearDamping: 0.05,
    angularDamping: 0.15,
  });
}

/**
 * An infinite static ground plane at y = `y`, rotated to face up.
 *
 * Worth adding well below the play area as a SAFETY NET: without one, anything
 * that slips past a collider falls forever, and "the player fell out of the
 * world" is indistinguishable from a crash.
 * @param {{ y?: number, material?: CANNON.Material }} [o]
 */
export function groundBody({ y = 0, material } = {}) {
  const body = new CANNON.Body({ mass: 0, shape: new CANNON.Plane(), material });
  body.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  body.position.set(0, y, 0);
  return body;
}
