/**
 * The compiled backend under web/backend/dist/ imports agent/scaffoldManifest.js
 * one directory deeper than the source. A fixed `../../scaffolding` resolved
 * to web/backend/scaffolding there and the registry threw at boot
 * (2026-10-03 engine9 rollback). The root must be found from either layout.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore — plain JS module
import { resolveScaffoldsRoot, SCAFFOLDS_ROOT } from '../lib/scaffoldsRoot.js';

let web: string;
beforeEach(() => {
  web = fs.mkdtempSync(path.join(os.tmpdir(), 'web-'));
  fs.mkdirSync(path.join(web, 'scaffolding'), { recursive: true });
  fs.writeFileSync(path.join(web, 'scaffolding', 'scaffold-manifest.schema.json'), '{}');
  fs.mkdirSync(path.join(web, 'backend', 'agent'), { recursive: true });
  fs.mkdirSync(path.join(web, 'backend', 'dist', 'agent'), { recursive: true });
  // A decoy with no schema must not win.
  fs.mkdirSync(path.join(web, 'backend', 'scaffolding'), { recursive: true });
});
afterEach(() => fs.rmSync(web, { recursive: true, force: true }));

describe('resolveScaffoldsRoot', () => {
  it('finds web/scaffolding from the source module directory', () => {
    expect(resolveScaffoldsRoot(path.join(web, 'backend', 'agent'))).toBe(path.join(web, 'scaffolding'));
  });
  it('finds web/scaffolding from the compiled dist copy', () => {
    expect(resolveScaffoldsRoot(path.join(web, 'backend', 'dist', 'agent'))).toBe(path.join(web, 'scaffolding'));
  });
  it('keeps the historical path when nothing matches', () => {
    const lonely = fs.mkdtempSync(path.join(os.tmpdir(), 'lonely-'));
    expect(resolveScaffoldsRoot(path.join(lonely, 'a', 'b'))).toBe(path.resolve(lonely, 'scaffolding'));
    fs.rmSync(lonely, { recursive: true, force: true });
  });
  it('resolves the real checkout to a directory holding the schema', () => {
    expect(fs.existsSync(path.join(SCAFFOLDS_ROOT, 'scaffold-manifest.schema.json'))).toBe(true);
  });
});
