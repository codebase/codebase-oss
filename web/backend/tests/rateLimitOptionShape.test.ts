/**
 * rateLimit() reads a per-tier `limits` table. Passing express-rate-limit
 * style `max` / `windowMs` is silently ignored (the route falls back to the
 * default table, which is unlimited for pro), so no route may do it.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const routesDir = fileURLToPath(new URL('../routes', import.meta.url));

function jsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return jsFiles(full);
    return full.endsWith('.js') ? [full] : [];
  });
}

describe('rateLimit option shape', () => {
  it('no route passes max/windowMs to rateLimit()', () => {
    const offenders = jsFiles(routesDir).filter((file) =>
      /rateLimit\(\{[^}]*\b(max|windowMs)\s*:/.test(readFileSync(file, 'utf8')));
    expect(offenders.map((f) => path.relative(routesDir, f))).toEqual([]);
  });
});
