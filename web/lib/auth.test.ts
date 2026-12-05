import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('NextAuth runtime configuration', () => {
  it('trusts the serving host for local previews and reverse proxies', () => {
    const source = readFileSync(join(__dirname, 'auth.ts'), 'utf8');

    expect(source).toMatch(/trustHost:\s*true/);
  });
});
