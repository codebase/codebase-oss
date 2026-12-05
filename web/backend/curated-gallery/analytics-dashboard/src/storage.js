// @ts-check
/**
 * localStorage wrapper with JSON + optional TTL. Returns sane defaults
 * when storage is unavailable (Safari private mode, disabled cookies).
 *
 *   storage.set('prefs', { theme: 'dark' });
 *   const prefs = storage.get('prefs', { theme: 'light' });
 *   storage.set('session', token, { ttl: 3600_000 }); // 1 hour
 */

function available() {
  try {
    const k = '__storage_test__';
    localStorage.setItem(k, k);
    localStorage.removeItem(k);
    return true;
  } catch {
    return false;
  }
}

const OK = available();

export const storage = {
  /**
   * @template T
   * @param {string} key
   * @param {T} [defaultValue]
   * @returns {T}
   */
  get(key, defaultValue = /** @type {any} */ (null)) {
    if (!OK) return defaultValue;
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return defaultValue;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && '__ttlExpires' in parsed) {
        if (Date.now() > parsed.__ttlExpires) {
          localStorage.removeItem(key);
          return defaultValue;
        }
        return parsed.value;
      }
      return parsed;
    } catch {
      return defaultValue;
    }
  },

  /**
   * @param {string} key
   * @param {unknown} value
   * @param {{ ttl?: number }} [options]  ttl in ms
   * @returns {boolean}
   */
  set(key, value, { ttl } = {}) {
    if (!OK) return false;
    try {
      const payload = ttl
        ? JSON.stringify({ __ttlExpires: Date.now() + ttl, value })
        : JSON.stringify(value);
      localStorage.setItem(key, payload);
      return true;
    } catch {
      return false;
    }
  },

  /** @param {string} key */
  remove(key) {
    if (!OK) return;
    localStorage.removeItem(key);
  },

  clear() {
    if (!OK) return;
    localStorage.clear();
  },
};
