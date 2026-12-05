import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import {
  appendProjectSource,
  collectProjectExportFiles,
  exportContentFor,
} from '../services/projectExportService.js';

const VANILLA_INDEX = [
  '<!DOCTYPE html>',
  '<html lang="en">',
  '  <body>',
  '    <div id="app"></div>',
  '    <script type="module" src="src/main.js"></script>',
  '    <!-- Codebase preview inspector — visual editor channel; safe no-op outside the workspace iframe. -->',
  '    <script src="assets/preview-inspector.js" defer></script>',
  '  </body>',
  '</html>',
  '',
].join('\n');

const NEXT_LAYOUT = [
  'import "styles/tailwind.css"',
  'import Script from "next/script"',
  '',
  'export default function RootLayout({ children }: { children: React.ReactNode }) {',
  '  return (',
  '    <html lang="en">',
  '      <body>',
  '        {children}',
  '        {/* Codebase preview inspector — visual editor channel; safe no-op',
  '            outside the workspace iframe. Loaded via next/script so it never',
  '            triggers an App Router hydration error (a raw <script> as a child',
  '            of <html> does). */}',
  '        <Script src="/preview-inspector.js" strategy="afterInteractive" />',
  '      </body>',
  '    </html>',
  '  )',
  '}',
  '',
].join('\n');

let root: string;

async function write(rel: string, content: string) {
  const full = path.join(root, rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, content);
}

beforeEach(async () => {
  root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'export-')));
  await write('index.html', VANILLA_INDEX);
  await write('assets/preview-inspector.js', '// platform');
  await write('assets/favicon.svg', '<svg/>');
  await write('src/main.js', 'console.log(1)');
  await write('src/AGENTS.md', '# agents');
  await write('AGENTS.md', '# agents');
  await write('CONTEXT.md', '# context');
  await write('RULES.md', '# rules');
  await write('README.md', '# my app');
  await write('.codebase/scaffold-manifest.json', '{}');
  await write('.codebase/codebase-check.mjs', 'process.exit(0)');
  await write('.codebase/deps-fingerprint.json', '{}');
  await write('.codebase-metadata.json', '{}');
  await write('.env', 'SECRET=1');
  await write('.env.example', 'SECRET=');
  await write('node_modules/x/index.js', '');
  await write('package.json', JSON.stringify({
    name: 'my-app',
    scripts: { 'codebase:check': 'node .codebase/codebase-check.mjs', dev: 'vite' },
  }, null, 2) + '\n');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('collectProjectExportFiles', () => {
  it('leaves platform-owned files out of the archive', async () => {
    const rels = (await collectProjectExportFiles(root)).map((f) => f.rel).sort();
    expect(rels).toEqual([
      '.env.example',
      'README.md',
      'assets/favicon.svg',
      'index.html',
      'package.json',
      'src/main.js',
    ]);
  });
});

describe('exportContentFor', () => {
  it('removes the preview-inspector hook from a static index.html', () => {
    const out = exportContentFor('index.html', VANILLA_INDEX);
    expect(out).not.toMatch(/preview-inspector/);
    expect(out).not.toMatch(/Codebase preview inspector/);
    expect(out).toContain('<script type="module" src="src/main.js"></script>');
    expect(out.endsWith('  </body>\n</html>\n')).toBe(true);
  });

  it('removes the next/script hook and its now-unused import from app/layout.tsx', () => {
    const out = exportContentFor('app/layout.tsx', NEXT_LAYOUT);
    expect(out).not.toMatch(/preview-inspector/);
    expect(out).not.toMatch(/Codebase preview inspector/);
    expect(out).not.toMatch(/next\/script/);
    expect(out).toContain('{children}\n      </body>');
  });

  it('keeps the next/script import when something else still uses it', () => {
    const src = NEXT_LAYOUT.replace('{children}', '{children}\n        <Script src="/analytics.js" />');
    const out = exportContentFor('app/layout.tsx', src);
    expect(out).toContain('import Script from "next/script"');
    expect(out).toContain('<Script src="/analytics.js" />');
    expect(out).not.toMatch(/preview-inspector/);
  });

  it('drops the platform check script from the root package.json', () => {
    const out = exportContentFor('package.json', JSON.stringify({
      name: 'my-app',
      scripts: { 'codebase:check': 'node .codebase/codebase-check.mjs', dev: 'vite' },
    }));
    expect(JSON.parse(out)).toEqual({ name: 'my-app', scripts: { dev: 'vite' } });
    expect(out.endsWith('\n')).toBe(true);
  });

  it('leaves a nested package.json and unrelated files untouched', () => {
    const nested = '{"scripts":{"codebase:check":"x"}}';
    expect(exportContentFor('packages/a/package.json', nested)).toBe(nested);
    expect(exportContentFor('src/main.js', 'x')).toBe('x');
    expect(exportContentFor('package.json', 'not json')).toBe('not json');
  });
});

describe('appendProjectSource', () => {
  it('writes transformed content for rewritten files and streams the rest', async () => {
    const files: any[] = [];
    const appended: any[] = [];
    const archive = {
      file: (full: string, opts: any) => files.push({ full, ...opts }),
      append: (content: string, opts: any) => appended.push({ content, ...opts }),
    };
    const count = await appendProjectSource(archive, root);
    expect(count).toBe(6);
    expect(appended.map((a) => a.name).sort()).toEqual(['index.html', 'package.json']);
    expect(appended.find((a) => a.name === 'index.html').content).not.toMatch(/preview-inspector/);
    expect(files.map((f) => f.name).sort()).toEqual(['.env.example', 'README.md', 'assets/favicon.svg', 'src/main.js']);
  });
});
