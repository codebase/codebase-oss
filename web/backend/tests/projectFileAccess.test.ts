/**
 * File routes must stay inside a project's real working tree: no symlink
 * escapes (imported repos keep symlinks) and no `.git/` (its config makes
 * host-side git run commands).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore — JS module
import { hasGitSegment, resolveExistingInside, resolveCreatableInside, isRealPathInside, removeSymlinks } from '../lib/projectFileAccess.js';

let base: string;
let root: string;
let outside: string;
beforeEach(() => {
  base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pfa-')));
  root = path.join(base, 'project');
  outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(root, 'src'), { recursive: true });
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(root, 'src', 'app.js'), 'ok');
  fs.writeFileSync(path.join(outside, 'secret.env'), 'STRIPE=sk_live');
});
afterEach(() => fs.rmSync(base, { recursive: true, force: true }));

describe('hasGitSegment', () => {
  it.each(['.git/config', '.GIT/config', 'sub/.git/hooks/pre-commit', 'a\\.git\\config', '.git'])('flags %s', (p) => {
    expect(hasGitSegment(p)).toBe(true);
  });
  it.each(['.gitignore', 'src/git.js', '.github/workflows/ci.yml', 'my.git.notes'])('allows %s', (p) => {
    expect(hasGitSegment(p)).toBe(false);
  });
});

describe('resolveExistingInside', () => {
  it('resolves a normal file', async () => {
    const r = await resolveExistingInside(root, 'src/app.js');
    expect(r.error).toBeUndefined();
    expect(r.realTarget).toBe(path.join(root, 'src', 'app.js'));
  });
  it('refuses a symlink that points outside the project', async () => {
    fs.symlinkSync(path.join(outside, 'secret.env'), path.join(root, 'leak'));
    expect((await resolveExistingInside(root, 'leak')).error?.status).toBe(403);
  });
  it('refuses a file reached through a symlinked directory', async () => {
    fs.symlinkSync(outside, path.join(root, 'h'));
    expect((await resolveExistingInside(root, 'h/secret.env')).error?.status).toBe(403);
  });
  it('refuses .git paths and lexical traversal', async () => {
    fs.mkdirSync(path.join(root, '.git'));
    fs.writeFileSync(path.join(root, '.git', 'config'), '');
    expect((await resolveExistingInside(root, '.git/config')).error?.status).toBe(403);
    expect((await resolveExistingInside(root, '../outside/secret.env')).error?.status).toBe(403);
  });
});

describe('resolveCreatableInside', () => {
  it('allows new nested paths inside the project', async () => {
    const r = await resolveCreatableInside(root, 'src/new/deep/file.ts');
    expect(r.error).toBeUndefined();
    expect(r.target).toBe(path.join(root, 'src', 'new', 'deep', 'file.ts'));
  });
  it('refuses creating under a symlinked directory that leaves the project', async () => {
    fs.symlinkSync(outside, path.join(root, 'h'));
    expect((await resolveCreatableInside(root, 'h/new/owned.js')).error?.status).toBe(403);
  });
  it('refuses writing through an existing or dangling symlink', async () => {
    fs.symlinkSync(path.join(outside, 'secret.env'), path.join(root, 'link'));
    fs.symlinkSync(path.join(outside, 'missing.txt'), path.join(root, 'dangling'));
    expect((await resolveCreatableInside(root, 'link')).error?.status).toBe(403);
    expect((await resolveCreatableInside(root, 'dangling')).error?.status).toBe(403);
  });
  it('refuses .git/config', async () => {
    expect((await resolveCreatableInside(root, '.git/config')).error?.status).toBe(403);
  });
});

describe('isRealPathInside + removeSymlinks', () => {
  it('rejects a search hit that resolves outside', async () => {
    fs.symlinkSync(path.join(outside, 'secret.env'), path.join(root, 'src', 'config.env'));
    expect(await isRealPathInside(root, path.join(root, 'src', 'config.env'))).toBe(false);
    expect(await isRealPathInside(root, path.join(root, 'src', 'app.js'))).toBe(true);
  });
  it('strips every symlink from an imported tree', async () => {
    fs.symlinkSync('/', path.join(root, 'rootfs'));
    fs.symlinkSync('/proc/self/environ', path.join(root, 'src', 'env'));
    expect(await removeSymlinks(root)).toBe(2);
    expect(fs.existsSync(path.join(root, 'src', 'app.js'))).toBe(true);
    expect(fs.readdirSync(root).sort()).toEqual(['src']);
  });
});
