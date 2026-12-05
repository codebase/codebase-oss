import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// @ts-expect-error - plain JS module
import { validateBuild } from '../agent/buildHelpers.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function nextFixture(source: string) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'codebase-next-validation-'));
  dirs.push(dir);
  await fs.mkdir(path.join(dir, 'app'), { recursive: true });
  await fs.writeFile(path.join(dir, 'app', 'page.tsx'), source);
  await fs.writeFile(
    path.join(dir, 'app', 'layout.tsx'),
    'export default function Layout({ children }) { return <html><body>{children}</body></html>; }',
  );
  return {
    dir,
    files: [
      { name: 'page.tsx', path: 'app/page.tsx' },
      { name: 'layout.tsx', path: 'app/layout.tsx' },
    ],
  };
}

describe('Next source validation', () => {
  it('rejects invalid TSX before preview startup', async () => {
    const { dir, files } = await nextFixture('export const deliberatelyBroken = ;');
    const result = await validateBuild(dir, files, 'nextjs');

    expect(result.valid).toBe(false);
    expect(result.warnings.join('\n')).toMatch(/app\/page\.tsx.*invalid syntax/i);
  });

  it('accepts syntactically valid TSX', async () => {
    const { dir, files } = await nextFixture(
      'export default function Page() { return <main>Hello</main>; }',
    );
    const result = await validateBuild(dir, files, 'nextjs');

    expect(result).toEqual({ valid: true, warnings: [] });
  });

  it('ignores generated TypeScript declaration files', async () => {
    const { dir, files } = await nextFixture(
      'export default function Page() { return <main>Hello</main>; }',
    );
    await fs.writeFile(
      path.join(dir, 'next-env.d.ts'),
      '/// <reference types="next" />\n',
    );
    files.push({ name: 'next-env.d.ts', path: 'next-env.d.ts' });

    const result = await validateBuild(dir, files, 'nextjs');
    expect(result).toEqual({ valid: true, warnings: [] });
  });

  it('ignores metadata-only source entries that are absent on disk', async () => {
    const { dir, files } = await nextFixture('export default function Page() { return <main />; }');
    files.push({ name: 'missing.tsx', path: 'app/missing.tsx' });
    const result = await validateBuild(dir, files, 'nextjs');

    expect(result).toEqual({ valid: true, warnings: [] });
  });
});
