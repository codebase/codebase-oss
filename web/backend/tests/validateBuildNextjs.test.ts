import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';

// @ts-expect-error — plain JS module
import { validateBuild } from '../agent/buildHelpers.js';

let projectDir: string;

beforeEach(() => {
  projectDir = mkdtempSync(path.join(tmpdir(), 'validateBuild-nextjs-'));
});

afterEach(() => {
  rmSync(projectDir, { recursive: true, force: true });
});

function file(p: string, size = 100) {
  return { name: path.basename(p), path: p, size };
}

describe('validateBuild — Next.js entry-point recognition', () => {
  it('accepts app router app/page.tsx', async () => {
    const result = await validateBuild(projectDir, [file('app/page.tsx'), file('app/layout.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts app router app/layout.tsx alone (page may be inside route group)', async () => {
    const result = await validateBuild(projectDir, [file('app/layout.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts route-grouped app router page', async () => {
    const result = await validateBuild(projectDir, [file('app/(marketing)/page.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts monorepo apps/<name>/app/page.tsx', async () => {
    const result = await validateBuild(projectDir, [file('apps/www/app/page.tsx'), file('apps/www/app/layout.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts pages router pages/index.tsx', async () => {
    const result = await validateBuild(projectDir, [file('pages/index.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts pages router pages/index.jsx', async () => {
    const result = await validateBuild(projectDir, [file('pages/index.jsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts pages router pages/index.js (no TS)', async () => {
    const result = await validateBuild(projectDir, [file('pages/index.js')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts pages router pages/_app.tsx alone (entry-via-_app is legal)', async () => {
    const result = await validateBuild(projectDir, [file('pages/_app.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('accepts monorepo apps/<name>/pages/index.tsx', async () => {
    const result = await validateBuild(projectDir, [file('apps/www/pages/index.tsx')], 'nextjs');
    expect(result.valid).toBe(true);
  });

  it('rejects a Next.js project with neither app/ nor pages/ entry', async () => {
    const result = await validateBuild(projectDir, [file('package.json'), file('next.config.ts')], 'nextjs');
    expect(result.valid).toBe(false);
    expect(result.warnings[0]).toMatch(/app\/page\.tsx, app\/layout\.tsx, or pages\/index/);
  });

  it('rejects the untouched Next.js starter root page', async () => {
    mkdirSync(path.join(projectDir, 'app'), { recursive: true });
    writeFileSync(path.join(projectDir, 'app', 'page.tsx'), [
      'import { Checklist } from "components/Checklist/Checklist";',
      'export default function Page() {',
      '  return <main><h1>Overview</h1><p>Work in progress across the team.</p><Checklist /></main>;',
      '}',
    ].join('\n'));

    const result = await validateBuild(projectDir, [file('app/page.tsx')], 'nextjs');

    expect(result.valid).toBe(false);
    expect(result.warnings).toEqual([
      'The default Next.js starter is still the root page — replace app/page.tsx with the requested experience before completing the build',
    ]);
  });

  it('accepts a customized Next.js root page', async () => {
    mkdirSync(path.join(projectDir, 'app'), { recursive: true });
    writeFileSync(path.join(projectDir, 'app', 'page.tsx'), 'export default function Page() { return <main>Northline Studio</main>; }');

    const result = await validateBuild(projectDir, [file('app/page.tsx')], 'nextjs');

    expect(result).toEqual({ valid: true, warnings: [] });
  });

  it('rejects a Base scaffold layout that drops its wallet provider wrapper', async () => {
    mkdirSync(path.join(projectDir, '.codebase'), { recursive: true });
    mkdirSync(path.join(projectDir, 'app'), { recursive: true });
    writeFileSync(
      path.join(projectDir, '.codebase', 'scaffold-manifest.json'),
      JSON.stringify({ scaffoldId: 'scaffold-base' }),
    );
    writeFileSync(
      path.join(projectDir, 'app', 'layout.tsx'),
      'import { Providers } from "./providers"; export default function Layout({ children }) { return <body>{children}</body> }',
    );

    const result = await validateBuild(
      projectDir,
      [file('app/page.tsx'), file('app/layout.tsx'), file('app/providers.tsx')],
      'nextjs',
    );

    expect(result.valid).toBe(false);
    expect(result.warnings.join('\n')).toContain('wrap {children} with <Providers>');
  });

  it('accepts a Base scaffold layout with its wallet provider wrapper', async () => {
    mkdirSync(path.join(projectDir, '.codebase'), { recursive: true });
    mkdirSync(path.join(projectDir, 'app'), { recursive: true });
    writeFileSync(
      path.join(projectDir, '.codebase', 'scaffold-manifest.json'),
      JSON.stringify({ scaffoldId: 'scaffold-base' }),
    );
    writeFileSync(
      path.join(projectDir, 'app', 'layout.tsx'),
      'import { Providers } from "./providers"; export default function Layout({ children }) { return <body><Providers>{children}</Providers></body> }',
    );

    const result = await validateBuild(
      projectDir,
      [file('app/page.tsx'), file('app/layout.tsx'), file('app/providers.tsx')],
      'nextjs',
    );

    expect(result.valid).toBe(true);
  });

  it('does not bleed into static project type', async () => {
    // A static project with no HTML files should still fail — the new
    // pages/ check must not accidentally accept non-Next.js shapes.
    mkdirSync(path.join(projectDir, 'pages'), { recursive: true });
    writeFileSync(path.join(projectDir, 'pages', 'index.tsx'), 'export default function Page() { return null; }');
    const result = await validateBuild(projectDir, [file('pages/index.tsx')], 'static');
    // 'static' validator looks for .html files, not pages/ — should still
    // fail because no HTML.
    expect(result.valid).toBe(false);
  });
});
