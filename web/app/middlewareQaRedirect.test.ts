import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const middlewareSource = fs.readFileSync(path.join(process.cwd(), 'middleware.ts'), 'utf8');

describe('middleware QA redirect', () => {
  it('never copies the QA token into a redirect URL', () => {
    expect(middlewareSource).not.toMatch(/searchParams\.set\(\s*['"]token['"]/);
  });

  it('keeps the QA token in an httpOnly cookie', () => {
    expect(middlewareSource).toMatch(/cookies\.set\(QA_TOKEN_COOKIE, qaToken, \{\s*httpOnly: true/);
  });
});
