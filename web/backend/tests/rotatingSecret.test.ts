import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readRotatingSecret } from '../lib/rotatingSecret.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempFile(contents: string) {
  const dir = mkdtempSync(path.join(tmpdir(), 'codebase-secret-'));
  tempDirs.push(dir);
  const file = path.join(dir, '.env.local');
  writeFileSync(file, contents);
  return file;
}

describe('readRotatingSecret', () => {
  it('returns the first non-empty file-backed value', () => {
    const first = tempFile('STRIPE_WEBHOOK_SECRET=whsec_first\n');
    const second = tempFile('STRIPE_WEBHOOK_SECRET=whsec_second\n');

    expect(readRotatingSecret('STRIPE_WEBHOOK_SECRET', [first, second]))
      .toBe('whsec_first');
  });

  it('skips missing files and empty values', () => {
    const empty = tempFile('STRIPE_WEBHOOK_SECRET=\n');
    const configured = tempFile('STRIPE_WEBHOOK_SECRET="whsec_rotated"\n');

    expect(readRotatingSecret('STRIPE_WEBHOOK_SECRET', [
      path.join(tmpdir(), 'codebase-does-not-exist'),
      empty,
      configured,
    ])).toBe('whsec_rotated');
  });

  it('returns undefined when no file defines the secret', () => {
    const unrelated = tempFile('STRIPE_SECRET_KEY=sk_test_example\n');
    expect(readRotatingSecret('STRIPE_WEBHOOK_SECRET', [unrelated])).toBeUndefined();
  });
});
