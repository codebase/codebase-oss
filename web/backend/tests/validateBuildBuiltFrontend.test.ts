import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

// @ts-expect-error plain JavaScript module
import { validateBuild } from '../agent/buildHelpers.js';

const temporaryDirs: string[] = [];

async function stage(files: Record<string, string>) {
  const projectDir = await fs.mkdtemp(path.join(os.tmpdir(), 'validate-built-'));
  temporaryDirs.push(projectDir);
  for (const [relativePath, contents] of Object.entries(files)) {
    const filePath = path.join(projectDir, relativePath);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, contents);
  }
  return {
    projectDir,
    files: Object.entries(files).map(([relativePath, contents]) => ({
      name: path.basename(relativePath),
      path: relativePath,
      size: Buffer.byteLength(contents),
    })),
  };
}

afterEach(async () => {
  await Promise.all(temporaryDirs.splice(0).map((dir) =>
    fs.rm(dir, { recursive: true, force: true }),
  ));
});

describe('validateBuild built frontend starter residue', () => {
  it('accepts a customized Vite app without a React root', async () => {
    const staged = await stage({
      'dist/index.html': '<!doctype html><html><body><div id="app"></div></body></html>',
      'src/main.ts': 'document.querySelector("#app").textContent = "Signal Garden";',
    });

    const result = await validateBuild(staged.projectDir, staged.files, 'built-frontend');

    expect(result).toEqual({ valid: true, warnings: [] });
  });

  it('rejects the untouched React starter even when dist is healthy', async () => {
    const staged = await stage({
      'dist/index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      'src/App.tsx': [
        'const APP_NAME = "Starter";',
        'export default () => <main><h1>Overview</h1><Checklist /></main>;',
      ].join('\n'),
    });

    const result = await validateBuild(staged.projectDir, staged.files, 'built-frontend');

    expect(result.valid).toBe(false);
    expect(result.warnings).toContain(
      'The default React starter is still the root app — replace src/App.tsx with the requested experience before completing the build',
    );
  });

  it('rejects the compact CodeBase fallback root left after a partial complex build', async () => {
    const staged = await stage({
      'dist/index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      'src/App.tsx': [
        'function App() {',
        '  return (',
        '    <main className="flex h-screen w-full items-center justify-center bg-[#FEF2F2] text-[#7F1D1D]">',
        '      <h1 className="text-3xl font-bold">CodeBase</h1>',
        '    </main>',
        '  );',
        '}',
        'export default App;',
      ].join('\n'),
      'src/pages/DashboardPage.tsx': '<section><h2>Real dashboard</h2></section>',
    });

    const result = await validateBuild(staged.projectDir, staged.files, 'built-frontend');

    expect(result.valid).toBe(false);
    expect(result.warnings).toContain(
      'The default React starter is still the root app — replace src/App.tsx with the requested experience before completing the build',
    );
  });

  it('accepts a concise intentional CodeBase screen with a real interaction', async () => {
    const staged = await stage({
      'dist/index.html': '<!doctype html><html><body><div id="root"></div></body></html>',
      'src/App.tsx': [
        'export default function App() {',
        '  return <main className="flex h-screen"><h1>CodeBase</h1><button>Open workspace</button></main>;',
        '}',
      ].join('\n'),
    });

    await expect(validateBuild(staged.projectDir, staged.files, 'built-frontend'))
      .resolves.toEqual({ valid: true, warnings: [] });
  });
});
