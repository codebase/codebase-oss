// @ts-check
/**
 * Object pool — the one thing the source game (Debug Protocol) lacked: it
 * `new`-ed every bullet/particle and `splice`d dead ones each frame, churning
 * the GC. A pool reuses fixed objects: `spawn()` grabs a dead one and runs
 * your init; `alive()` iterates the live ones; freeing is just a flag.
 *
 * Usage:
 *   const bullets = new Pool(() => ({ x:0, y:0, vx:0, vy:0, dead:true }));
 *   const b = bullets.spawn(o => { o.x = px; o.y = py; o.vy = -600; });
 *   for (const b of bullets.alive()) { b.y += b.vy*dt; if (offscreen) b.dead = true; }
 *
 * Every pooled object MUST have a boolean `dead` field; `dead:true` means free.
 */

/**
 * @template T
 */
export class Pool {
  /**
   * @param {() => T & { dead: boolean }} factory  makes a fresh (dead) object
   * @param {number} [cap]  hard cap — spawns beyond this are dropped (a backstop)
   */
  constructor(factory, cap = 512) {
    this._factory = factory;
    this._cap = cap;
    /** @type {Array<T & { dead: boolean }>} */
    this._items = [];
  }

  /**
   * Activate a pooled object (reusing a dead one, or growing up to cap).
   * @param {(o: T & { dead: boolean }) => void} init
   * @returns {(T & { dead: boolean }) | null}
   */
  spawn(init) {
    let obj = null;
    for (const it of this._items) {
      if (it.dead) { obj = it; break; }
    }
    if (!obj) {
      if (this._items.length >= this._cap) return null; // backstop
      obj = this._factory();
      this._items.push(obj);
    }
    obj.dead = false;
    init(obj);
    return obj;
  }

  /** Iterate only the live objects. @returns {Array<T & { dead: boolean }>} */
  alive() {
    return this._items.filter((it) => !it.dead);
  }

  /** Free every object (e.g. on restart). */
  clear() {
    for (const it of this._items) it.dead = true;
  }

  /** Count of live objects. @returns {number} */
  get count() {
    let n = 0;
    for (const it of this._items) if (!it.dead) n++;
    return n;
  }
}
