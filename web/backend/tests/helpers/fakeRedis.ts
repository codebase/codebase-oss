/**
 * Minimal in-memory stand-in for the ioredis calls the idempotency store
 * makes: SET with EX/NX, GET, DEL. TTLs are recorded, not enforced.
 */
export function createFakeRedis() {
  const values = new Map<string, string>();
  const ttls = new Map<string, number>();
  return {
    values,
    ttls,
    async set(key: string, value: string, ...args: Array<string | number>) {
      if (args.includes('NX') && values.has(key)) return null;
      values.set(key, value);
      const ex = args.indexOf('EX');
      if (ex >= 0) ttls.set(key, Number(args[ex + 1]));
      return 'OK';
    },
    async get(key: string) {
      return values.get(key) ?? null;
    },
    async del(key: string) {
      ttls.delete(key);
      return values.delete(key) ? 1 : 0;
    },
  };
}
