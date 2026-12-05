import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const WEB_DIR = path.resolve(__dirname, '..');
const ROOTS = ['app', 'components', 'lib'];
// workspace/** is owned separately; tests quote literals on purpose.
const SKIP = /(^|\/)(node_modules|workspace)(\/|$)|\.test\.tsx?$/;
const ALLOWED_FILE = 'lib/publicUrls.ts';

// Role mailboxes with their own conventions (security.txt, QA test users).
const ALLOWED_ADDRESSES = new Set(['security@codebase.design']);

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(WEB_DIR, dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (SKIP.test(rel)) return [];
    if (statSync(path.join(WEB_DIR, rel)).isDirectory()) return sourceFiles(rel);
    return /\.(ts|tsx)$/.test(name) ? [rel] : [];
  });
}

describe('public contact points', () => {
  it('spells GitHub, Discord and contact mail only in lib/publicUrls.ts', () => {
    const offenders: string[] = [];
    for (const file of ROOTS.flatMap(sourceFiles)) {
      if (file === ALLOWED_FILE) continue;
      const source = readFileSync(path.join(WEB_DIR, file), 'utf8');
      for (const match of source.matchAll(/https:\/\/(?:github\.com\/codebase[\w-]*|discord\.(?:gg|com)\/[\w/]+)/g)) {
        offenders.push(`${file}: ${match[0]}`);
      }
      for (const match of source.matchAll(/\b[a-z]+@codebase\.design\b/g)) {
        if (!ALLOWED_ADDRESSES.has(match[0])) offenders.push(`${file}: ${match[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
