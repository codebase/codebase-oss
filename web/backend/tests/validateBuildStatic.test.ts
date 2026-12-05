import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { validateBuild } from '../agent/buildHelpers.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function stageStaticProject(homeSource: string) {
  const projectDir = await mkdtemp(path.join(os.tmpdir(), 'codebase-static-validator-'));
  tempDirs.push(projectDir);
  const html = '<!doctype html><html lang="en"><head><title>Test</title></head><body><main id="app"></main></body></html>';
  await mkdir(path.join(projectDir, 'src/pages'), { recursive: true });
  await writeFile(path.join(projectDir, 'index.html'), html);
  await writeFile(path.join(projectDir, 'src/pages/home.js'), homeSource);
  return {
    projectDir,
    files: [
      { name: 'index.html', path: 'index.html', size: html.length },
      { name: 'home.js', path: 'src/pages/home.js', size: homeSource.length },
    ],
  };
}

describe('validateBuild static starter detection', () => {
  it('rejects a technically healthy build that still opens on the scaffold starter', async () => {
    const staged = await stageStaticProject("const items = storage.get('starter.items', SEED); el('h1', null, 'Overview');");
    const result = await validateBuild(staged.projectDir, staged.files, 'static');

    expect(result.valid).toBe(false);
    expect(result.warnings).toContain(
      'The default vanilla starter is still the root page — replace src/pages/home.js with the requested experience before completing the build',
    );
  });

  it('accepts a static root page after the starter content is replaced', async () => {
    const staged = await stageStaticProject("export default function render() { return 'Tip Calculator'; }");
    const result = await validateBuild(staged.projectDir, staged.files, 'static');

    expect(result).toEqual({ valid: true, warnings: [] });
  });
});
