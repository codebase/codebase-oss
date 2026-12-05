/**
 * Scaffold smoke test — verifies every scaffold is drop-in-ready.
 *
 * For each scaffold under web/scaffolding/, this suite:
 *   1. Loads its manifest (.codebase/scaffold-manifest.json).
 *   2. Verifies entryFiles all exist on disk.
 *   3. Verifies node_modules is present when manifest claims preinstalled.
 *   4. Verifies the manifest's claimed entry files match what
 *      protectedPathGuard.loadProtectedPaths() resolves — preventing drift
 *      between the validator's protected list and the manifest.
 *   5. Verifies RULES.md and CONTEXT.md are present and non-empty.
 *
 * The actual `npm run build` per scaffold is opt-in (env-gated) because
 * it costs minutes per scaffold. CI runs it nightly; local devs only run
 * the cheap structural checks by default. Set SCAFFOLD_SMOKE_BUILD=1 to
 * include the build in the suite.
 *
 * Reference: feature-workspace-validatorAsAGate §scaffold-smoke and the
 * 2026-04-26 ongoing-trait incident (agent deletes scaffold files
 * because scaffold drift went undetected).
 */
import { describe, it, expect, afterAll } from 'vitest';
import { promises as fsp } from 'fs';
import os from 'os';
import path from 'path';
import { pathToFileURL } from 'url';
// @ts-expect-error JS module imported into TS test
import { listAllScaffolds, stageScaffold, verifyScaffoldIntegrity } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { loadProtectedPaths } from '../agent/protectedPathGuard.js';
// @ts-expect-error JS module imported into TS test
import { projectTypeForScaffold } from '../services/projectService.js';
// @ts-expect-error JS module imported into TS test
import { isBaseScaffold } from '../services/scaffoldResolver.js';

const RUN_BUILDS = process.env.SCAFFOLD_SMOKE_BUILD === '1';

/** The framework vocabulary, read from the schema so it cannot go stale. */
const KNOWN_FRAMEWORKS: string[] = JSON.parse(
  await fsp.readFile(
    path.resolve(__dirname, '..', '..', 'scaffolding', 'scaffold-manifest.schema.json'),
    'utf-8',
  ),
).properties.framework.enum;

describe('Scaffold smoke — every scaffold is drop-in-ready', async () => {
  const scaffolds = await listAllScaffolds();

  it('finds at least the expected app scaffolds', () => {
    const ids = scaffolds.map((s) => s.scaffoldId).sort();
    expect(ids).toEqual(
      expect.arrayContaining([
        'scaffold-vanilla',
        'scaffold-react',
        'scaffold-next',
      ]),
    );
  });

  it('every scaffold has an explicit validator project-type mapping', () => {
    for (const { scaffoldId, manifest } of scaffolds) {
      expect(projectTypeForScaffold(scaffoldId), scaffoldId).toBe(manifest?.projectType);
      expect(['static', 'built-frontend', 'nextjs'], scaffoldId).toContain(manifest?.projectType);
    }
  });

  it('no scaffold commits node_modules', async () => {
    // Reads git rather than the filesystem: locally installed modules are
    // gitignored noise, but a *tracked* node_modules would bloat every clone
    // and ship stale dependencies to every generated project.
    const { execFileSync } = await import('child_process');
    const tracked = execFileSync(
      'git',
      ['ls-files', '--', '*/node_modules/*'],
      { cwd: path.join(process.cwd(), '..', 'scaffolding'), encoding: 'utf-8' },
    ).trim();
    expect(tracked, `tracked node_modules:\n${tracked}`).toBe('');
  });

  for (const entry of scaffolds) {
    const { scaffoldId, manifest } = entry;
    describe(scaffoldId, async () => {
      // Every scaffold is materialised the way a project receives it — the
      // base with presets/<name>/ overlaid for a preset, and the shared kit
      // (check runner, engine/SFX helpers) copied in — so the checks below
      // run against the complete tree, not the scaffold directory alone.
      const scaffoldRoot: string = await stageScaffold(
        scaffoldId,
        await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-smoke-`)),
      );
      afterAll(async () => {
        await fsp.rm(scaffoldRoot, { recursive: true, force: true });
      });

      it('has a manifest at .codebase/scaffold-manifest.json', () => {
        expect(manifest).not.toBeNull();
      });

      it('manifest scaffoldId matches directory name', () => {
        expect(manifest.scaffoldId).toBe(scaffoldId);
        expect(manifest._warning).toBeUndefined();
      });

      it('manifest declares a recognized framework', () => {
        // Read the vocabulary from the schema rather than restating it. The
        // hardcoded copy went stale the moment threejs-vanilla was added and
        // failed every 3D scaffold until someone noticed.
        expect(KNOWN_FRAMEWORKS).toContain(manifest.framework);
      });

      it('manifest declares live-preview and edit-surface contracts', () => {
        expect(Array.isArray(manifest.editableFiles)).toBe(true);
        expect(manifest.editableFiles.length).toBeGreaterThan(0);
        expect(Array.isArray(manifest.guardedFiles)).toBe(true);
        expect(manifest.guardedFiles).toContain('.codebase/scaffold-manifest.json');
        expect(manifest.checkCommand).toBe('npm run codebase:check');

        // No-dev-server scaffolds (vanilla family) legitimately omit a
        // previewCommand — files are served directly from disk. Discriminate
        // on the previewCommand field itself rather than previewMode, since
        // built scaffolds (react) also report previewMode === 'static'
        // for their dist/ output while still shipping a Vite dev server.
        if (manifest.previewCommand === null) {
          expect(manifest.previewPortEnv).toBeNull();
        } else {
          expect(typeof manifest.previewCommand).toBe('string');
          expect(manifest.previewCommand).toContain('$PORT');
          expect(manifest.previewCwd || '.').not.toContain('..');
          expect(manifest.previewReadyPath || '/').toMatch(/^\//);
          expect(manifest.previewPortEnv).toBe('PORT');
        }
      });

      it('all manifest.entryFiles exist on disk', async () => {
        const integrity = await verifyScaffoldIntegrity(scaffoldRoot, manifest);
        expect(integrity.ok, `missing: ${integrity.missing.join(', ')}`).toBe(true);
        // The same answer before materialisation: the clone-time check reads
        // the scaffold directory and must count kit destinations as present.
        const source = await verifyScaffoldIntegrity(entry.scaffoldRoot, manifest, entry.presetRoot);
        expect(source.ok, `missing at source: ${source.missing.join(', ')}`).toBe(true);
      });

      it('preinstalledModules claim matches reality', async () => {
        // Only the "claims preinstalled" direction is a repo invariant. The
        // reverse is not: node_modules is gitignored, so a local `npm install`
        // or a harness build legitimately creates one without changing what the
        // scaffold ships. Asserting equality made this test read the developer's
        // machine instead of the repo. The invariant that actually matters —
        // node_modules is never committed — is checked once, below.
        if (!manifest.preinstalledModules) return;

        const nm = path.join(scaffoldRoot, 'node_modules');
        let hasNm = false;
        try {
          const stat = await fsp.stat(nm);
          hasNm = stat.isDirectory();
        } catch { hasNm = false; }
        expect(
          hasNm,
          `${scaffoldId} claims preinstalledModules but ships no node_modules`,
        ).toBe(true);
      });

      it('RULES.md is present and non-empty', async () => {
        const rules = await fsp.readFile(path.join(scaffoldRoot, 'RULES.md'), 'utf-8');
        expect(rules.length).toBeGreaterThan(50);
        expect(rules).toContain('Scaffold Invariants');
        if (scaffoldId === 'scaffold-vanilla') {
          expect(rules).toContain('Spread child arrays into native DOM collection methods');
          expect(rules).toContain('replaceChildren(...rows)');
          expect(rules).toContain('[object HTMLElement]');
        }
      });

      it('CONTEXT.md is present and non-empty', async () => {
        const ctx = await fsp.readFile(path.join(scaffoldRoot, 'CONTEXT.md'), 'utf-8');
        expect(ctx.length).toBeGreaterThan(50);
      });

      it('codebase:check script is present', async () => {
        const checkPath = path.join(scaffoldRoot, '.codebase', 'codebase-check.mjs');
        const script = await fsp.readFile(checkPath, 'utf-8');
        // The scaffold ships a stub; the runner it imports is materialised
        // from the kit and is what prints the marker the governor reads.
        const runner = await fsp.readFile(path.join(scaffoldRoot, '.codebase', 'check', 'runner.mjs'), 'utf-8');
        expect(script).toContain("from './check/runner.mjs'");
        expect(runner).toContain('CODEBASE_CHECK_RESULT');
        expect(Array.isArray(manifest.check?.rules), `${scaffoldId} lists no check.rules`).toBe(true);

        const pkg = JSON.parse(await fsp.readFile(path.join(scaffoldRoot, 'package.json'), 'utf-8'));
        expect(pkg.scripts?.['codebase:check']).toBe('node .codebase/codebase-check.mjs');
      });

      it('ships no preview inspector — the preview route injects and serves it', async () => {
        const walk = async (dir: string): Promise<string[]> => {
          const out: string[] = [];
          for (const entry of await fsp.readdir(dir, { withFileTypes: true })) {
            if (entry.name === 'node_modules') continue;
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) out.push(...await walk(full));
            else out.push(path.relative(scaffoldRoot, full));
          }
          return out;
        };
        const files = await walk(scaffoldRoot);
        expect(files.filter((f) => /preview-inspector/.test(f))).toEqual([]);
        for (const rel of files.filter((f) => /\.(?:html|tsx|jsx)$/.test(f))) {
          expect(await fsp.readFile(path.join(scaffoldRoot, rel), 'utf-8'), rel).not.toMatch(/preview-inspector/);
        }
      });

      it('codebase:check passes on the pristine scaffold', async () => {
        const { execFileSync } = await import('child_process');
        const raw = execFileSync('node', ['.codebase/codebase-check.mjs', '--json'], {
          cwd: scaffoldRoot,
          encoding: 'utf-8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 30_000,
        });
        const result = JSON.parse(raw);
        expect(result.ok, JSON.stringify(result.errors, null, 2)).toBe(true);
      });

      const ruleIds: string[] = (manifest.check?.rules || []).map((rule: { id: string }) => rule.id);
      /** Copy the staged tree, apply `mutate`, run the check; the caller inspects the report. */
      const checkMutant = async (
        mutate: (root: string) => Promise<void>,
        env: Record<string, string> = {},
      ): Promise<{ status: number | null; report: any }> => {
        const { spawnSync } = await import('child_process');
        const os = await import('os');
        const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-mutant-`));
        try {
          await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true, filter: (source) => path.basename(source) !== 'node_modules' });
          await mutate(tmpRoot);
          const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
            cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000, env: { ...process.env, ...env },
          });
          return { status: result.status, report: JSON.parse(result.stdout) };
        } finally {
          await fsp.rm(tmpRoot, { recursive: true, force: true });
        }
      };
      const codes = (items: Array<{ code: string }>) => items.map((item) => item.code);

      it('the pristine scaffold emits no hints — verify-hint is retired and guarded build output is not announced', async () => {
        const { report } = await checkMutant(async (root) => {
          // Build output that the model cannot edit anyway (dist/** is guarded).
          await fsp.mkdir(path.join(root, 'dist'), { recursive: true });
          await fsp.writeFile(path.join(root, 'dist', 'index.html'), '<!doctype html>');
        });
        expect(report.hints).toEqual([]);
        expect(codes(report.warnings)).not.toContain('generated-output-present');
      });

      if (ruleIds.includes('undefined-css-var')) {
        it('codebase:check rejects a var(--x) nothing defines, and accepts one with a fallback', async () => {
          const target = ['styles/app.css', 'src/index.css', 'styles/tailwind.css', 'index.html']
            .find((file) => scaffoldRoot && require('fs').existsSync(path.join(scaffoldRoot, file)))!;
          const { status, report } = await checkMutant(async (root) => {
            const file = path.join(root, target);
            const rule = '.mutant { color: var(--nope); background: var(--also-nope, red); }';
            if (target.endsWith('.html')) {
              await fsp.writeFile(file, (await fsp.readFile(file, 'utf-8')).replace('</head>', `<style>${rule}</style></head>`));
            } else {
              await fsp.appendFile(file, `\n${rule}\n`);
            }
          });
          expect(status).toBe(1);
          const undefinedVars = report.errors.filter((item: { code: string }) => item.code === 'undefined-css-var');
          expect(undefinedVars).toEqual([
            expect.objectContaining({ file: target, message: expect.stringContaining('--nope') }),
          ]);
          expect(JSON.stringify(undefinedVars)).not.toContain('--also-nope');
        });
      }

      if (ruleIds.includes('svg-path-syntax')) {
        it('codebase:check rejects a <path d> the browser cannot parse, and accepts compact arc flags', async () => {
          // The eight-number arc a production smoke saw a model write for a download icon.
          const broken = 'M4 17v2a2 2 2 0 0 0 2 2h12a2 2 2 0 0 0 2-2v-2';
          const compact = 'M12 2a10 10 0 10 0 20A10 10 0 00 12 2Z';
          const { status, report } = await checkMutant(async (root) => {
            await fsp.mkdir(path.join(root, 'icons'), { recursive: true });
            await fsp.writeFile(path.join(root, 'icons', 'download.html'), `<svg viewBox="0 0 24 24"><path d="${broken}"/></svg>\n`);
            await fsp.writeFile(path.join(root, 'icons', 'ring.html'), `<svg viewBox="0 0 24 24"><path d="${compact}"/><path d={icon.d}/></svg>\n`);
          });
          expect(status).toBe(1);
          const findings = report.errors.filter((item: { code: string }) => item.code === 'svg-path-syntax');
          expect(findings).toEqual([
            expect.objectContaining({ file: 'icons/download.html', message: expect.stringContaining('not valid path data') }),
          ]);
        });
      }

      if (ruleIds.includes('missing-named-export')) {
        it('codebase:check rejects a static import of a name the local module does not export', async () => {
          const { status, report } = await checkMutant(async (root) => {
            await fsp.mkdir(path.join(root, 'src', 'mutant'), { recursive: true });
            await fsp.writeFile(path.join(root, 'src', 'mutant', 'habits.js'), 'export const weekProgress = () => 1;\nexport function listHabits() { return []; }\n');
            await fsp.writeFile(path.join(root, 'src', 'mutant', 'stats.js'), "import { weekProgress, weekProgressChart } from './habits.js';\nexport const stats = [weekProgress, weekProgressChart];\n");
            await fsp.writeFile(path.join(root, 'src', 'mutant', 'barrel.js'), "export * from './habits.js';\n");
            await fsp.writeFile(path.join(root, 'src', 'mutant', 'viaBarrel.js'), "import { anythingGoes } from './barrel.js';\nexport default anythingGoes;\n");
            await fsp.writeFile(path.join(root, 'src', 'mutant', 'lost.js'), "import { toast } from '../pages/toast.js';\nimport './theme.css';\nexport const lost = toast;\n");
          });
          expect(status).toBe(1);
          // A relative import that resolves to nothing is reported once per specifier with the
          // repair-matched code, by whichever rule owns path resolution on this scaffold.
          const unresolved = report.errors.filter((item: { code: string; file: string }) => item.code === 'missing-local-import' && item.file === 'src/mutant/lost.js');
          expect(unresolved.map((item: { message: string }) => item.message).sort()).toEqual([
            'Local import "../pages/toast.js" does not resolve to a project file. Create the imported module or remove the stale import.',
            'Local import "./theme.css" does not resolve to a project file. Create the imported module or remove the stale import.',
          ]);
          const findings = report.errors.filter((item: { code: string }) => item.code === 'missing-named-export');
          expect(findings).toEqual([
            expect.objectContaining({ file: 'src/mutant/stats.js', message: expect.stringContaining("'weekProgressChart'") }),
          ]);
          // The exported name is only mentioned as a suggestion in the hint, never as missing.
          expect(findings[0].message).not.toContain("'weekProgress'");
          expect(findings[0].hint).toContain('weekProgress');
        });
      }

      if (ruleIds.includes('page-without-main')) {
        it('codebase:check rejects a page that drops its <main> landmark', async () => {
          const { status, report } = await checkMutant(async (root) => {
            const file = path.join(root, 'app', 'page.tsx');
            const source = await fsp.readFile(file, 'utf-8');
            expect(source).toMatch(/<main[\s>]/);
            await fsp.writeFile(file, source.replace(/<main(\s|>)/g, '<div$1').replace(/<\/main>/g, '</div>'));
          });
          expect(status).toBe(1);
          expect(report.errors.filter((item: { code: string }) => item.code === 'page-without-main')).toEqual([
            expect.objectContaining({ file: 'app/page.tsx', message: expect.stringContaining('no <main> landmark') }),
          ]);
        });
      }

      if (ruleIds.includes('starter-file-still-present')) {
        it('warns while a starter file is byte-identical, stops once it is replaced, and flags template copy', async () => {
          const starters: string[] = manifest.starterFiles;
          expect(starters.length).toBeGreaterThan(0);
          const pristine = await checkMutant(async () => {});
          expect(pristine.status).toBe(0);
          expect(pristine.report.warnings.filter((w: { code: string }) => w.code === 'starter-file-still-present').map((w: { file: string }) => w.file))
            .toEqual(starters);
          expect(pristine.report.warnings.find((w: { code: string }) => w.code === 'starter-file-still-present'))
            .toMatchObject({ file: starters[0], message: expect.stringContaining('starter page') });
          expect(codes(pristine.report.warnings)).not.toContain('starter-copy-present');

          const edited = await checkMutant(async (root) => {
            const file = path.join(root, starters[0]);
            await fsp.writeFile(file, `${await fsp.readFile(file, 'utf-8')}\n// Coming soon: the product's first screen\n`);
            await fsp.writeFile(path.join(root, starters[0].replace(/[^/]+$/, 'stub.js')), 'export const label = "Coming soon";\n');
          });
          const stillPresent = edited.report.warnings.filter((w: { code: string }) => w.code === 'starter-file-still-present');
          expect(stillPresent.map((w: { file: string }) => w.file)).toEqual(starters.slice(1));
          // Template copy is caught in code, not in the comment that mentions it.
          expect(edited.report.warnings.filter((w: { code: string }) => w.code === 'starter-copy-present'))
            .toEqual([expect.objectContaining({ file: starters[0].replace(/[^/]+$/, 'stub.js'), message: expect.stringContaining('Coming soon') })]);
        });
      }

      if (ruleIds.includes('unregistered-hash-route')) {
        it('codebase:check rejects #/ links the router cannot resolve and accepts registered, dynamic and parent routes', async () => {
          const broken = await checkMutant(async (root) => {
            const index = path.join(root, 'index.html');
            await fsp.writeFile(index, (await fsp.readFile(index, 'utf-8')).replace(
              '</main>',
              '</main><a href="#/missing">x</a><a href="#/counter/7">parent fallback</a><a href="#/settings">ok</a>',
            ));
            await fsp.writeFile(path.join(root, 'src', 'pages', 'extra.js'), [
              '// @ts-check',
              'import { el } from "../dom.js";',
              'export default function render(container) {',
              '  const id = 3;',
              '  container.append(el("a", { href: `#/items/${id}` }, "detail"));',
              '  window.__router.go("/nowhere");',
              '}',
            ].join('\n'));
          });
          expect(broken.status).toBe(1);
          const unregistered = broken.report.errors.filter((item: { code: string }) => item.code === 'unregistered-hash-route');
          expect(unregistered.map((item: { file: string; message: string }) => [item.file, item.message.match(/#(\/\S*) has/)![1]]))
            .toEqual([['index.html', '/missing'], ['src/pages/extra.js', '/items/:param'], ['src/pages/extra.js', '/nowhere']]);

          const registered = await checkMutant(async (root) => {
            await fsp.writeFile(path.join(root, 'src', 'pages', 'extra.js'), '// @ts-check\nexport default function render(container) { container.innerHTML = `<a href="#/items/${1}">d</a>`; }\n');
            const main = path.join(root, 'src', 'main.js');
            await fsp.writeFile(main, (await fsp.readFile(main, 'utf-8')).replace(
              "{ path: '/settings',",
              "{ path: '/items/:id', label: 'Item', nav: false, load: () => import('./pages/extra.js') },\n    { path: '/settings',",
            ));
          });
          expect(codes(registered.report.errors)).not.toContain('unregistered-hash-route');
        });
      }

      if (ruleIds.includes('browser-router-without-basename')) {
        it('codebase:check rejects BrowserRouter / createBrowserRouter without a basename', async () => {
          const broken = await checkMutant(async (root) => {
            await fsp.writeFile(path.join(root, 'src', 'routes.tsx'), [
              'import { BrowserRouter, Routes, Route } from "react-router-dom";',
              'export const AppRoutes = () => <BrowserRouter><Routes><Route path="/" element={<p>home</p>} /></Routes></BrowserRouter>;',
            ].join('\n'));
            await fsp.writeFile(path.join(root, 'src', 'router.ts'), 'import { createBrowserRouter } from "react-router-dom";\nexport const router = createBrowserRouter([{ path: "/", element: null }]);\n');
          });
          expect(broken.status).toBe(1);
          expect(broken.report.errors.filter((item: { code: string }) => item.code === 'browser-router-without-basename'))
            .toEqual([
              expect.objectContaining({ file: 'src/router.ts', hint: expect.stringContaining('/preview/<projectId>/') }),
              expect.objectContaining({ file: 'src/routes.tsx', hint: expect.stringContaining('HashRouter') }),
            ]);

          const fixed = await checkMutant(async (root) => {
            await fsp.writeFile(path.join(root, 'src', 'routes.tsx'), 'import { BrowserRouter } from "react-router-dom";\nexport const R = () => <BrowserRouter basename={import.meta.env.BASE_URL}><p>x</p></BrowserRouter>;\n');
            await fsp.writeFile(path.join(root, 'src', 'router.ts'), 'import { createBrowserRouter } from "react-router-dom";\nexport const router = createBrowserRouter([{ path: "/", element: null }], { basename: "/app" });\n');
          });
          expect(codes(fixed.report.errors)).not.toContain('browser-router-without-basename');
        });
      }

      if (ruleIds.includes('next-hydration-hazard')) {
        it('codebase:check warns (never errors, even strict) about render-time random, time and browser globals', async () => {
          const hazardous = await checkMutant(async (root) => {
            await fsp.writeFile(path.join(root, 'components', 'Clock.tsx'), [
              '"use client"',
              'export function Clock() {',
              '  const theme = localStorage.getItem("theme");',
              '  return <time>{new Date().toLocaleTimeString()} {Math.random()} {theme}</time>;',
              '}',
            ].join('\n'));
          }, { CODEBASE_CHECK_STRICT: '1' });
          expect(hazardous.status).toBe(0);
          expect(codes(hazardous.report.errors)).not.toContain('next-hydration-hazard');
          expect(hazardous.report.warnings.filter((w: { code: string }) => w.code === 'next-hydration-hazard')).toEqual([
            expect.objectContaining({ file: 'components/Clock.tsx', message: expect.stringMatching(/Math\.random\(\), new Date\(\), localStorage/) }),
          ]);

          const safe = await checkMutant(async (root) => {
            await fsp.writeFile(path.join(root, 'components', 'Clock.tsx'), [
              '"use client"',
              'import { useEffect, useState } from "react";',
              'export function Clock({ onPick }: { onPick: (n: number) => void }) {',
              '  const [now, setNow] = useState("");',
              '  useEffect(() => { setNow(new Date().toLocaleTimeString()); const t = localStorage.getItem("theme"); void t; }, []);',
              '  const handlePick = () => onPick(Math.random());',
              '  const label = typeof window !== "undefined" ? window.location.hash : "";',
              '  return <button onClick={() => onPick(Date.now())} onFocus={handlePick}>{now}{label}</button>;',
              '}',
            ].join('\n'));
          });
          expect(codes(safe.report.warnings)).not.toContain('next-hydration-hazard');
        });
      }

      if (scaffoldId === 'scaffold-2d-shooter') {
        it('frame-loop judges the delta clamp, not a 0.05 somewhere in the file', async () => {
          const loop = (clamp: string) => [
            '// @ts-check',
            'export function run(step) {',
            '  let last = 0;',
            '  const frame = (t) => { let dt = (t - last) / 1000; last = t;',
            `    ${clamp}`,
            '    step(dt); requestAnimationFrame(frame); };',
            '  requestAnimationFrame(frame);',
            '}',
            'export const FADE = "rgba(0,0,0,0.05)";',
          ].join('\n');
          const unclamped = await checkMutant(async (root) => { await fsp.writeFile(path.join(root, 'src', 'engine.js'), loop('')); });
          expect(codes(unclamped.report.warnings)).toContain('unclamped-delta');
          const clamped = await checkMutant(async (root) => { await fsp.writeFile(path.join(root, 'src', 'engine.js'), loop('if (dt > 0.05) dt = 0.05;')); });
          expect(codes(clamped.report.warnings)).not.toContain('unclamped-delta');
        });
      }

      if (scaffoldId === 'scaffold-react') {
        it('codebase:check reports every missing local source import in one pass', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-react-imports-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => path.basename(source) !== 'node_modules',
            });
            await fsp.symlink(path.resolve(process.cwd(), 'node_modules'), path.join(tmpRoot, 'node_modules'));
            await fsp.mkdir(path.join(tmpRoot, 'src', 'valid', 'panel'), { recursive: true });
            await fsp.writeFile(path.join(tmpRoot, 'src', 'valid', 'Widget.tsx'), 'export const Widget = () => null;\n');
            await fsp.writeFile(path.join(tmpRoot, 'src', 'valid', 'panel', 'index.ts'), 'export const Panel = 1;\n');
            await fsp.writeFile(path.join(tmpRoot, 'src', 'valid', 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>\n');
            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'App.tsx'),
              [
                'import React from "react";',
                'import { Widget } from "@/valid/Widget";',
                'import { Panel } from "./valid/panel";',
                'import logo from "./valid/logo.svg?url";',
                'import { MissingA } from "@/features/MissingA";',
                'export { MissingB } from "./features/MissingB";',
                'const lazy = import("./features/MissingC");',
                'export default function App() { return <img src={logo} alt={`${Panel}${Widget}${lazy}`} />; }',
              ].join('\n'),
            );

            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status, result.stderr).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors.filter((item: { code: string }) => item.code === 'missing-local-import'))
              .toEqual([
                expect.objectContaining({ file: 'src/App.tsx', message: expect.stringContaining('@/features/MissingA') }),
                expect.objectContaining({ file: 'src/App.tsx', message: expect.stringContaining('./features/MissingB') }),
                expect.objectContaining({ file: 'src/App.tsx', message: expect.stringContaining('./features/MissingC') }),
              ]);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (scaffoldId === 'scaffold-next') {
        it('reports literal redirects whose App Router destination is missing', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-next-redirects-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => path.basename(source) !== 'node_modules',
            });
            await fsp.writeFile(
              path.join(tmpRoot, 'app', 'page.tsx'),
              'import { redirect } from "next/navigation"; export default function Home() { redirect("/dashboard"); }\n',
            );
            let result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toContainEqual(expect.objectContaining({
              code: 'missing-next-redirect-target',
              file: 'app/page.tsx',
              message: expect.stringContaining('/dashboard'),
            }));

            await fsp.mkdir(path.join(tmpRoot, 'app', '(app)', 'dashboard'), { recursive: true });
            await fsp.writeFile(
              path.join(tmpRoot, 'app', '(app)', 'dashboard', 'page.tsx'),
              'export default function Dashboard() { return <main>Dashboard</main>; }\n',
            );
            result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status, result.stderr).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (scaffoldId === 'scaffold-next') {
        it('codebase:check rejects /api/placeholder image sources', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-placeholder-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => !source.split(path.sep).some((part) => (
                part === 'node_modules' || part === '.next' || part === '.turbo'
              )),
            });
            const sourceRoot = path.join(tmpRoot, 'app');
            await fsp.writeFile(
              path.join(sourceRoot, 'broken-placeholder.tsx'),
              `export const broken = <img src="/api/placeholder?name=hero" alt="Hero" />;\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'reserved-preview-placeholder-route',
                  file: expect.stringContaining('broken-placeholder.tsx'),
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (
        scaffoldId === 'scaffold-next'
        || isBaseScaffold(scaffoldId)
      ) {
        it('codebase:check rejects next/font/google in sandboxed builds', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-font-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => !source.split(path.sep).some((part) => (
                part === 'node_modules' || part === '.next' || part === '.turbo'
              )),
            });
            const sourceRoot = path.join(tmpRoot, 'app');
            await fsp.writeFile(
              path.join(sourceRoot, 'broken-font.tsx'),
              `import { DM_Sans } from "next/font/google";\nexport const font = DM_Sans({ subsets: ["latin"] });\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            if (isBaseScaffold(scaffoldId)) {
              expect(report.errors).toEqual(
                expect.arrayContaining([
                  expect.objectContaining({
                    code: 'base-google-font',
                    file: expect.stringContaining('broken-font.tsx'),
                  }),
                ]),
              );
            } else {
              expect(report.errors).toEqual(
                expect.arrayContaining([
                  expect.objectContaining({
                    code: 'sandbox-google-font-import',
                    file: expect.stringContaining('broken-font.tsx'),
                  }),
                ]),
              );
            }
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (isBaseScaffold(scaffoldId)) {
        it('codebase:check keeps the layout mini-app ready (ready component + fc:miniapp embed)', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-miniapp-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => !source.split(path.sep).some((part) => (
                part === 'node_modules' || part === '.next' || part === '.turbo'
              )),
            });
            const layoutPath = path.join(tmpRoot, 'app', 'layout.tsx');
            const layout = await fsp.readFile(layoutPath, 'utf-8');
            // A model "simplifying" the layout drops both the ready component
            // and the embed metadata; the check must name each loss.
            const stripped = layout
              .replace(/\s*<MiniAppReady\s*\/>/, '')
              .replace(/\s*other:\s*miniAppEmbedMeta\(\),/, '');
            expect(stripped).not.toBe(layout);
            await fsp.writeFile(layoutPath, stripped);
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const codes = JSON.parse(result.stdout).errors.map((error: { code: string }) => error.code);
            expect(codes).toEqual(expect.arrayContaining(['miniapp-ready-missing', 'embed-meta-missing']));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (isBaseScaffold(scaffoldId)) {
        it('codebase:check rejects a second unclamped game loop and base-kit hooks without the app id', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-kit-rules-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => !source.split(path.sep).some((part) => (
                part === 'node_modules' || part === '.next' || part === '.turbo'
              )),
            });
            // A model-written effect that owns its own rAF loop and derives dt
            // from timestamps without clamping: tunnels after a tab switch.
            await fsp.mkdir(path.join(tmpRoot, 'components', 'fx'), { recursive: true });
            await fsp.writeFile(
              path.join(tmpRoot, 'components', 'fx', 'Spin.tsx'),
              '"use client";\nimport { useEffect } from "react";\nexport function Spin() {\n  useEffect(() => {\n    let last = performance.now();\n    let raf = 0;\n    const tick = (now: number) => { const dt = (now - last) / 1000; last = now; void dt; raf = requestAnimationFrame(tick); };\n    raf = requestAnimationFrame(tick);\n    return () => cancelAnimationFrame(raf);\n  }, []);\n  return null;\n}\n',
            );
            // A kit hook with no appId, and a raw kit write that never mentions one.
            await fsp.writeFile(
              path.join(tmpRoot, 'app', 'broken-save.tsx'),
              '"use client";\nimport { useSubmitScore } from "@/lib/onchain";\nexport function BrokenSave() { const save = useSubmitScore(); return <button onClick={() => save.submit(1)}>save</button>; }\n',
            );
            await fsp.writeFile(
              path.join(tmpRoot, 'app', 'raw-post.tsx'),
              '"use client";\nimport { useWriteContract } from "wagmi";\nimport { codebasePostsAbi } from "@/lib/onchain";\nexport function RawPost() { const { writeContract } = useWriteContract(); return <button onClick={() => writeContract({ address: "0x106aF02b289DC3072F5E6eF2589BB85876D04602", abi: codebasePostsAbi, functionName: "post", args: ["0x00", "gm"] })}>post</button>; }\n',
            );
            // Strict, like the build sandbox: the loop finding is a warning promoted to an error.
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
              env: { ...process.env, CODEBASE_CHECK_STRICT: '1' },
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'game-loop-unclamped-delta', file: 'components/fx/Spin.tsx' }),
              expect.objectContaining({ code: 'onchain-hook-without-appid', file: 'app/broken-save.tsx', message: expect.stringContaining('useSubmitScore') }),
              expect.objectContaining({ code: 'onchain-hook-without-appid', file: 'app/raw-post.tsx' }),
            ]));
            // The shipped runtime and starter trip neither rule.
            expect(report.errors.filter((e: { file?: string }) => !/Spin|broken-save|raw-post/.test(e.file || ''))).toEqual([]);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (scaffoldId === 'scaffold-next') {
        it('codebase:check rejects event props in Next Server Components', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-next-event-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.writeFile(
              path.join(tmpRoot, 'app', 'page.tsx'),
              '/*\n"use client"\n*/\nexport default function Page() { return <main><form onSubmit={() => {}}>Submit</form></main>; }\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'next-server-component-event-handler', file: 'app/page.tsx' }),
            ]));
            await fsp.writeFile(
              path.join(tmpRoot, 'app', 'page.tsx'),
              '/* orientation */\n"use client";\nexport default function Page() { return <main><form onSubmit={() => {}}>Submit</form></main>; }\n',
            );
            const clientResult = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(clientResult.status).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (scaffoldId === 'scaffold-game') {
        it('codebase:check rejects unsupported KAPLAY anchor names', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-anchor-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidHud = k.add([k.text("HUD"), k.anchor("end"), k.area()]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'invalid-kaplay-anchor',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check requires opacity for fading KAPLAY lifespan objects', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-lifespan-opacity-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            const gamePath = path.join(tmpRoot, 'src', 'game.js');
            await fsp.appendFile(
              gamePath,
              `\nconst fadingPickup = k.add([k.rect(12, 18), k.lifespan(9, { fade: 1.2 })]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({
                code: 'kaplay-fading-lifespan-without-opacity',
                file: 'src/game.js',
              }),
            ]));

            const unsafeSource = await fsp.readFile(gamePath, 'utf-8');
            await fsp.writeFile(
              gamePath,
              unsafeSource.replace(
                `const fadingPickup = k.add([k.rect(12, 18), k.lifespan(9, { fade: 1.2 })]);`,
                `const fadingPickup = k.add([k.rect(12, 18), k.opacity(1), k.lifespan(9, { fade: 1.2 })]);`,
              ),
            );
            const safeResult = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(safeResult.status).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects rotate() on KAPLAY vectors', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-vec2-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst points = [k.vec2(1, 0)].map((p) => p.rotate(45));\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'invalid-kaplay-vec2-rotate',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects canvas-style KAPLAY transform calls', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-transform-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nk.onDraw(() => { k.push(); k.translate(k.vec2(4, 4)); k.pop(); });\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'invalid-kaplay-transform-stack',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects unsupported KAPLAY draw components', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-draw-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidTile = k.add([k.rect(20, 20), k.draw(() => { k.drawCircle({ radius: 4 }); })]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'invalid-kaplay-draw-component',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects scene constants read before declaration', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-tdz-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              [
                '',
                'k.scene("broken-tdz", () => {',
                '  let gameSpeed = BASE_SPEED;',
                '  const BASE_SPEED = 280;',
                '});',
                '',
              ].join('\n'),
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'kaplay-constant-used-before-declaration',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects statically out-of-bounds row-major grid writes', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-grid-bounds-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              [
                '',
                'const brokenLevel = (() => {',
                '  const g = empty(3, 4);',
                "  g[3][1] = { type: 'F', rot: 0, fixed: true };",
                '  return g;',
                '})();',
                '',
              ].join('\n'),
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({
                code: 'kaplay-grid-index-out-of-bounds',
                file: 'src/game.js',
                message: expect.stringContaining('g[3][1]'),
              }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check permits in-bounds and dynamic grid writes', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-grid-bounds-near-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              [
                '',
                'const validLevel = (() => {',
                '  const grid = empty(3, 4);',
                "  grid[2][3] = { type: 'F', rot: 0, fixed: true };",
                '  grid[row][col] = nextCell;',
                '  return grid;',
                '})();',
                '',
              ].join('\n'),
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects unsupported KAPLAY object pointer handlers', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-pointer-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidButton = k.add([k.rect(20, 20), k.area()]);\ninvalidButton.onUnhover(() => {});\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'invalid-kaplay-object-pointer-handler',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects clickable KAPLAY objects without an area', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-click-area-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidButton = k.add([k.rect(20, 20)]);\ninvalidButton.onClick(() => {});\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'kaplay-click-without-area',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects object scale reads without a scale component', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-scale-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              '\nconst player = k.add([k.rect(20, 20)]);\nplayer.scale?.y;\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'kaplay-scale-without-component', file: 'src/game.js' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects numeric scale assignment and scalar coordinate lerp together', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-scalar-api-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              '\nconst courier = k.add([k.rect(20, 20), k.pos(40, 40), k.scale(1)]);\ncourier.scale = 1.08;\ncourier.pos.x = courier.pos.x.lerp(120, 0.2);\ncourier.visible = false;\nconst pauseOverlay = k.add([k.rect(320, 180), k.hidden = true]);\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'invalid-kaplay-scalar-scale-assignment', file: 'src/game.js' }),
              expect.objectContaining({ code: 'invalid-kaplay-scalar-lerp', file: 'src/game.js' }),
              expect.objectContaining({ code: 'invalid-kaplay-visible-property', file: 'src/game.js' }),
              expect.objectContaining({ code: 'invalid-kaplay-hidden-component-assignment', file: 'src/game.js' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects object angle animation without a rotate component', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-angle-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              '\nconst boat = k.add([k.polygon([k.vec2(0, 0), k.vec2(8, 0), k.vec2(4, 6)]), k.pos(40, 40)]);\nboat.angle = k.lerp(boat.angle, 0, 0.2);\nconst buoy = k.add([k.circle(8), k.pos(80, 40), k.rotate(0)]);\nbuoy.angle = k.lerp(buoy.angle, 12, 0.2);\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const angleErrors = JSON.parse(result.stdout).errors.filter(
              (entry: { code: string }) => entry.code === 'kaplay-angle-without-component',
            );
            expect(angleErrors).toEqual([
              expect.objectContaining({ file: 'src/game.js', message: expect.stringContaining('boat.angle') }),
            ]);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects a nonnumeric top-level KAPLAY scale option', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-config-scale-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              "\nwindow.kaplay({ width: 320, height: 180, scale: 'fit' });\n",
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'invalid-kaplay-config-scale', file: 'src/game.js' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects the removed KAPLAY solid component', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-solid-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              '\nk.add([k.rect(64, 16), k.area(), k.body({ isStatic: true }), k.solid()]);\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'invalid-kaplay-solid-component', file: 'src/game.js' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects unsupported KAPLAY object and draw APIs', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-runtime-apis-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `
const apiEnemy = k.add([k.rect(12, 12), k.area(), k.body()]);
apiEnemy.isTouching('left');
const apiPlayer = k.add([k.rect(12, 12), k.area(), k.body()]);
apiPlayer.isGround();
let apiCamera = k.add([k.pos(0, 0)]);
apiCamera.follow();
k.drawRect({ pos: k.vec2(0, 0), size: k.vec2(12, 8), color: k.rgb(255, 0, 0) });
`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'invalid-kaplay-is-touching', file: 'src/game.js' }),
              expect.objectContaining({ code: 'invalid-kaplay-is-ground', file: 'src/game.js' }),
              expect.objectContaining({ code: 'invalid-kaplay-follow-call', file: 'src/game.js' }),
              expect.objectContaining({ code: 'invalid-kaplay-draw-rect-size', file: 'src/game.js' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check leaves same-named custom helper methods alone', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-runtime-api-near-miss-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `
const collisionProbe = { isTouching() { return false; }, isGround() { return false; }, follow() {} };
collisionProbe.isTouching('left');
collisionProbe.isGround();
collisionProbe.follow();
k.drawRect({ pos: k.vec2(0, 0), width: 12, height: 8, color: k.rgb(255, 0, 0) });
const customBody = k.add([
  k.rect(12, 12),
  k.area(),
  k.body(),
  { isTouching() { return false; }, isGround() { return false; }, follow() {} },
]);
customBody.isTouching('left');
customBody.isGround();
customBody.follow();
function firstScope() { const repeated = k.add([k.rect(4, 4), k.body()]); return repeated; }
function secondScope() { const repeated = k.add([k.rect(4, 4), k.body()]); return repeated; }
k.add([k.pos(0, 0), k.follow(customBody)]);
k.drawRect({ width: 12, height: 8, size: k.vec2(12, 8) });
// k.drawRect({ size: k.vec2(12, 8) });
const documentation = 'k.drawRect({ size: k.vec2(12, 8) })';
`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects KAPLAY tweens without setter callbacks', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-tween-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidFade = k.add([k.opacity(0)]);\nk.tween(invalidFade.opacity, 1, 0.3, { delay: 0.2 });\nk.tween(0, 1, 0.2);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'invalid-kaplay-tween-callback',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects rect and text on one KAPLAY object', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-components-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidButton = k.add([\n  k.rect(120, 40),\n  k.text("Pause", { size: 18 }),\n  k.pos(20, 20),\n]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'conflicting-kaplay-sized-components',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects a custom radius already owned by k.rect()', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-radius-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidTower = k.add([\n  k.rect(150, 68, { radius: 8 }),\n  { outline: 2, radius: 8 },\n]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({
                  code: 'conflicting-kaplay-component-radius',
                file: 'src/game.js',
              }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects a custom radius already owned by k.circle()', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-circle-radius-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invalidRange = k.add([\n  k.circle(80),\n  { outline: 2, radius: 80, draw() {} },\n]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({
                code: 'conflicting-kaplay-component-radius',
                file: 'src/game.js',
              }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check permits unrelated or nested custom radius values', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-radius-near-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst noOwnedRadius = k.add([k.rect(20, 20), { radius: 4 }]);\nconst nestedRadius = k.add([k.rect(20, 20, { style: { radius: 4 } }), { radius: 2, outline: 1 }]);\nconst circleWithoutCustomRadius = k.add([k.circle(20), { outline: 1 }]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects a KAPLAY area without shape geometry', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-game-area-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.appendFile(
              path.join(tmpRoot, 'src', 'game.js'),
              `\nconst invisiblePlayer = k.add([\n  k.pos(k.center()),\n  k.area(),\n  k.color(255, 255, 255),\n  "player",\n]);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'kaplay-area-without-shape',
                  file: 'src/game.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (isBaseScaffold(scaffoldId)) {
        it('codebase:check blocks secrets in client code and reports the finding shape the engine reads', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-secret-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, {
              recursive: true,
              filter: (source) => !source.split(path.sep).some((part) => part === 'node_modules' || part === '.next'),
            });
            await fsp.writeFile(
              path.join(tmpRoot, 'lib', 'signer.ts'),
              '// never do this: PRIVATE_KEY in a comment is fine\nexport const key = process.env.PRIVATE_KEY;\nexport const raw = "0x' + 'ab'.repeat(32) + '";\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report).toMatchObject({ tool: 'codebase:check', scaffoldId, ok: false });
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'base-client-secret', file: 'lib/signer.ts' }),
              expect.objectContaining({ code: 'base-hex-literal', file: 'lib/signer.ts' }),
            ]));

            await fsp.rm(path.join(tmpRoot, 'lib', 'signer.ts'));
            await fsp.rm(path.join(tmpRoot, 'app', 'ConnectWallet.tsx'));
            const wiring = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(wiring.status).toBe(1);
            expect(JSON.parse(wiring.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'base-missing-wiring', file: 'app/ConnectWallet.tsx' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('pins the official Base Account connector to the advertised chain', async () => {
          const config = await fsp.readFile(path.join(scaffoldRoot, 'lib/web3/config.ts'), 'utf-8');
          const wallet = await fsp.readFile(path.join(scaffoldRoot, 'app/ConnectWallet.tsx'), 'utf-8');
          const pkg = JSON.parse(
            await fsp.readFile(path.join(scaffoldRoot, 'package.json'), 'utf-8'),
          );
          const nextConfig = await fsp.readFile(
            path.join(scaffoldRoot, 'next.config.ts'),
            'utf-8',
          );

          expect(config).toContain('from "wagmi/connectors"');
          expect(config).toContain('baseAccount({ appName: APP_NAME })');
          expect(config).not.toContain('baseAccountConnector');
          expect(config).toContain('NEXT_PUBLIC_CODEBASE_BUILDER_CODE');
          expect(config).toContain('NEXT_PUBLIC_BUILDER_CODE');
          expect(config).toContain('new Set');
          expect(config).toContain('Attribution.toDataSuffix({ codes: builderCodes })');
          expect(wallet).toContain('connect({ connector, chainId: activeChain.id })');

          // @base-org/account imports @coinbase/cdp-sdk from its browser entry.
          // Recent CDP SDK releases expose x402 helpers through optional peers;
          // Next/Turbopack still resolves those dynamic imports at compile time.
          for (const dependency of [
            '@x402/core',
            '@x402/evm',
            '@x402/extensions',
            '@x402/svm',
          ]) {
            expect(pkg.dependencies?.[dependency], `${scaffoldId} missing ${dependency}`).toBe('2.19.0');
          }

          // Wagmi exposes its Tempo connector from the same connector barrel.
          // Next dev resolves that optional peer even though Base apps do not
          // use Tempo, so generated previews need it installed.
          expect(pkg.dependencies?.accounts, `${scaffoldId} missing accounts`).toBe('0.12.2');

          // Relative asset prefixes are valid for static exports but rejected
          // by next dev, which powers live Codebase previews.
          expect(nextConfig).toContain(
            'assetPrefix: process.env.NODE_ENV === "production" ? "." : undefined',
          );
        });
      }

      if (scaffoldId === 'scaffold-vanilla') {
        it('merges functional partial store patches without dropping sibling state', async () => {
          const storeModule = await import(`${pathToFileURL(path.join(scaffoldRoot, 'src', 'store.js')).href}?partial-store-test`);
          const store = storeModule.createStore({ incidents: [1, 2], filters: { search: '' } });
          store.set((previous: { filters: { search: string } }) => ({
            filters: { ...previous.filters, search: 'qa' },
          }));
          expect(store.state).toEqual({ incidents: [1, 2], filters: { search: 'qa' } });
        });
        it('passes parsed hash query parameters to route pages', async () => {
          const router = await fsp.readFile(path.join(scaffoldRoot, 'src', 'router.js'), 'utf-8');
          expect(router).toContain('query: URLSearchParams');
          expect(router).toContain('query: new URLSearchParams(query)');
          expect(router).toContain('container.replaceChildren();');
          expect(router.indexOf('container.replaceChildren();'))
            .toBeLessThan(router.indexOf('const result = render(container, { path, query, params:'));
          expect(router).toContain('render(container, { path, query, params:');
        });

        it('resolves nested detail URLs through a declared parent route', async () => {
          const moduleUrl = pathToFileURL(path.join(scaffoldRoot, 'src', 'router.js'));
          moduleUrl.searchParams.set('nested-route-test', String(Date.now()));
          const { resolveRouteLoader, resolveRouteMatch } = await import(moduleUrl.href);
          const overview = () => Promise.resolve({ default: () => {} });
          const applications = () => Promise.resolve({ default: () => {} });
          const detail = () => Promise.resolve({ default: () => {} });
          const routes = {
            '/': overview,
            '/applications': applications,
            '/applications/:id': detail,
          };

          expect(resolveRouteLoader(routes, '/applications')).toBe(applications);
          expect(resolveRouteLoader(routes, '/applications/new-record')).toBe(detail);
          expect(resolveRouteMatch(routes, '/applications/record%201')).toEqual({
            loader: detail,
            params: { id: 'record 1' },
          });
          expect(resolveRouteLoader(routes, '/applications/')).toBe(applications);
          expect(resolveRouteLoader(routes, '/applications/new-record/edit')).toBe(applications);
          expect(resolveRouteLoader(routes, '/unknown/record')).toBeUndefined();
          expect(resolveRouteLoader(routes, '/unknown')).toBeUndefined();
        });

        it('applies a JSON-persisted theme before first paint', async () => {
          const html = await fsp.readFile(path.join(scaffoldRoot, 'index.html'), 'utf-8');
          const bootstrap = html.match(/<script>\s*(\/\* Apply persisted theme[\s\S]*?)<\/script>/)?.[1];
          expect(bootstrap).toBeTruthy();

          const localStorage = { getItem: () => JSON.stringify('dark') };
          const document = { documentElement: { dataset: { theme: 'auto' } } };
          Function('localStorage', 'document', bootstrap!)(localStorage, document);

          expect(document.documentElement.dataset.theme).toBe('dark');
        });

        it('derives desktop and mobile navigation from one route descriptor array', async () => {
          const [html, main, shell, styles] = await Promise.all([
            fsp.readFile(path.join(scaffoldRoot, 'index.html'), 'utf-8'),
            fsp.readFile(path.join(scaffoldRoot, 'src', 'main.js'), 'utf-8'),
            fsp.readFile(path.join(scaffoldRoot, 'src', 'app-shell.js'), 'utf-8'),
            fsp.readFile(path.join(scaffoldRoot, 'styles', 'components.css'), 'utf-8'),
          ]);

          expect(html).toContain('id="desktop-nav"');
          expect(html).toContain('id="mobile-nav"');
          expect(html).toContain('id="nav-toggle"');
          expect(html).not.toContain('<a href="#/counter">Counter</a>');
          expect(main).toContain('const appConfig = {');
          expect(main).toContain('pages: [');
          expect(main).toContain("import { initAppShell } from './app-shell.js'");
          expect(main).toContain('@property {boolean} [nav]');
          expect(shell).toContain('visibleNavigationPages(config.pages)');
          expect(shell).toContain('desktopNav.replaceChildren(...navigationPages.map(createLink))');
          expect(shell).toContain('mobileNav.replaceChildren(...navigationPages.map(createLink))');
          expect(shell).toContain("activePath.startsWith(`${linkPath}/`)");
          expect(styles).toContain('.mobile-nav:not([hidden])');
        });

        it('never exposes dynamic or explicitly hidden routes in primary navigation', async () => {
          const moduleUrl = pathToFileURL(path.join(scaffoldRoot, 'src', 'app-shell.js'));
          moduleUrl.searchParams.set('hidden-route-test', String(Date.now()));
          const { visibleNavigationPages } = await import(moduleUrl.href);
          const pages = [
            { path: '/', label: 'Dashboard' },
            { path: '/cases', label: 'Cases' },
            { path: '/cases/:id', label: 'Case' },
            { path: '/settings', label: 'Settings', nav: false },
          ];

          expect(visibleNavigationPages(pages)).toEqual(pages.slice(0, 2));
        });

        it('keeps long modal forms contained inside a short preview viewport', async () => {
          const styles = await fsp.readFile(
            path.join(scaffoldRoot, 'styles', 'components.css'),
            'utf-8',
          );
          const modalRule = styles.match(/\.modal\s*\{([\s\S]*?)\n\}/)?.[1] || '';

          expect(modalRule).toContain('max-height: calc(100dvh - (2 * var(--space-4)))');
          expect(modalRule).toContain('overflow-y: auto');
          expect(modalRule).toContain('overscroll-behavior: contain');
        });

        it('rejects modal math outside a CSS function before browser QA', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-vanilla-modal-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            const cssPath = path.join(tmpRoot, 'styles', 'components.css');
            const css = await fsp.readFile(cssPath, 'utf-8');
            await fsp.writeFile(
              cssPath,
              css
                .replace('max-height: calc(100vh - (2 * var(--space-4)));\n', '')
                .replace(
                  'max-height: calc(100dvh - (2 * var(--space-4)));',
                  'max-height: min(100dvh, 100vh) - (2 * var(--space-4));',
                ),
            );

            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
            });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'vanilla-modal-viewport-containment' }),
            ]));

            await fsp.writeFile(
              cssPath,
              css
                .replace('max-height: calc(100vh - (2 * var(--space-4)));\n', '')
                .replace(
                  'max-height: calc(100dvh - (2 * var(--space-4)));',
                  'max-height: 90dvh;',
                ),
            );
            const valid = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
            });
            expect(valid.status).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('storage rejects invalid keys instead of silently writing an unreachable value', async () => {
          const moduleUrl = pathToFileURL(path.join(scaffoldRoot, 'src', 'storage.js'));
          moduleUrl.searchParams.set('invalid-storage-key-test', String(Date.now()));
          const { storage } = await import(moduleUrl.href);

          expect(() => storage.get(null as unknown as string, [])).toThrow('storage.get() requires a non-empty string key');
          expect(() => storage.set('', [])).toThrow('storage.set() requires a non-empty string key');
          expect(() => storage.remove('   ')).toThrow('storage.remove() requires a non-empty string key');
        });

        it('el() falls back to attributes for read-only reflected properties', async () => {
          const attributes = new Map<string, string>();
          const input = {
            className: '',
            style: {},
            dataset: {},
            get list() { return null; },
            setAttribute: (key: string, value: string) => attributes.set(key, value),
            addEventListener: () => {},
            append: () => {},
          };
          const previousDocument = globalThis.document;
          Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: {
              createElement: () => input,
              createElementNS: () => input,
            },
          });

          try {
            const { pathToFileURL } = await import('url');
            const moduleUrl = pathToFileURL(path.join(scaffoldRoot, 'src', 'dom.js'));
            moduleUrl.searchParams.set('test', String(Date.now()));
            const { el } = await import(moduleUrl.href);

            el('input', { list: 'assignee-list' });

            expect(attributes.get('list')).toBe('assignee-list');
          } finally {
            Object.defineProperty(globalThis, 'document', {
              configurable: true,
              value: previousDocument,
            });
          }
        });

        it('el() applies controlled select values after option children exist', async () => {
          class TestNode {
            className = '';
            style = {};
            dataset = {};
            children: TestNode[] = [];
            value = '';
            setAttribute() {}
            addEventListener() {}
            append(...children: unknown[]) {
              this.children.push(...children.filter((child): child is TestNode => child instanceof TestNode));
            }
          }
          class TestSelect extends TestNode {
            #value = '';
            get value() { return this.#value; }
            set value(next: string) {
              this.#value = this.children.some((child) => child.value === String(next)) ? String(next) : '';
            }
          }

          const previousDocument = globalThis.document;
          const previousNode = globalThis.Node;
          Object.defineProperty(globalThis, 'Node', { configurable: true, value: TestNode });
          Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: {
              createElement: (tag: string) => tag === 'select' ? new TestSelect() : new TestNode(),
              createElementNS: () => new TestNode(),
            },
          });

          try {
            const moduleUrl = pathToFileURL(path.join(scaffoldRoot, 'src', 'dom.js'));
            moduleUrl.searchParams.set('controlled-select-test', String(Date.now()));
            const { el } = await import(moduleUrl.href);
            const select = el('select', { value: 'in_progress' }, [
              el('option', { value: 'open' }, 'Open'),
              el('option', { value: 'in_progress' }, 'In progress'),
            ]);

            expect(select.value).toBe('in_progress');
          } finally {
            Object.defineProperty(globalThis, 'document', { configurable: true, value: previousDocument });
            Object.defineProperty(globalThis, 'Node', { configurable: true, value: previousNode });
          }
        });

        it('el() and mount() flatten nested conditional child arrays', async () => {
          class TestNode {
            className = '';
            style = {};
            dataset = {};
            appended: unknown[] = [];
            replaced: unknown[] = [];
            setAttribute() {}
            addEventListener() {}
            append(...children: unknown[]) { this.appended.push(...children); }
            replaceChildren(...children: unknown[]) { this.replaced = children; }
          }

          const previousDocument = globalThis.document;
          const previousNode = globalThis.Node;
          Object.defineProperty(globalThis, 'Node', {
            configurable: true,
            value: TestNode,
          });
          Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: {
              createElement: () => new TestNode(),
              createElementNS: () => new TestNode(),
            },
          });

          try {
            const { pathToFileURL } = await import('url');
            const moduleUrl = pathToFileURL(path.join(scaffoldRoot, 'src', 'dom.js'));
            moduleUrl.searchParams.set('nested-test', String(Date.now()));
            const { el, mount } = await import(moduleUrl.href);
            const child = new TestNode();
            const root = el('div', null, ['alpha', [child, false, [2, null]]]);
            expect(root.appended).toEqual(['alpha', child, '2']);

            const container = new TestNode();
            mount(container as unknown as Element, [['head'], [child, ['tail']]]);
            expect(container.replaced).toEqual(['head', child, 'tail']);

            const cyclic: unknown[] = [];
            cyclic.push(cyclic);
            for (const [helper, render] of [
              ['el()', (value: unknown) => el('div', null, value)],
              ['mount()', (value: unknown) => mount(container as unknown as Element, value)],
            ] as const) {
              expect(() => render([[() => {}]])).toThrow(`${helper} received a function child`);
              expect(() => render([[{ invalid: true }]])).toThrow(`${helper} received an invalid object child`);
              expect(() => render(cyclic)).toThrow(`${helper} received a cyclic child array`);
            }
          } finally {
            Object.defineProperty(globalThis, 'document', {
              configurable: true,
              value: previousDocument,
            });
            Object.defineProperty(globalThis, 'Node', {
              configurable: true,
              value: previousNode,
            });
          }
        });

        it('codebase:check rejects SVG markup passed as an el() text child', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-vanilla-svg-text-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'broken-icon.js'),
              `// @ts-check\nimport { el } from './dom.js';\nexport const icon = el('span', null, '<svg viewBox="0 0 24 24"></svg>');\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({ code: 'vanilla-svg-rendered-as-text', file: 'src/broken-icon.js' }),
              ]),
            );

            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'broken-icon.js'),
              `// @ts-check\nimport { el } from './dom.js';\nconst svg = '<svg viewBox="0 0 24 24"></svg>';\nexport const icon = el('span', { html: svg });\n`,
            );
            const validResult = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(validResult.status, validResult.stdout || validResult.stderr).toBe(0);
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects a used DOM helper missing from its named import', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-vanilla-dom-import-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'missing-import.js'),
              `// @ts-check\nimport { el } from './dom.js';\nexport const cards = () => $$('.card').map(el => el.textContent);\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'vanilla-missing-dom-helper-import',
                  file: 'src/missing-import.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });

        it('codebase:check rejects query parsing from the stripped route path', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-vanilla-query-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'pages', 'broken-query.js'),
              `// @ts-check\nexport default function render(container, ctx) {\n  const query = ctx.path.split('?')[1] || '';\n  container.textContent = query;\n}\n`,
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], {
              cwd: tmpRoot,
              encoding: 'utf-8',
              timeout: 30_000,
            });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  code: 'vanilla-query-from-route-path',
                  file: 'src/pages/broken-query.js',
                }),
              ]),
            );
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (manifest.framework === 'threejs-vite' || manifest.framework === 'phaser-vite') {
        it('codebase:check rejects the mistakes that break this bundled tier', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-vite-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true, filter: (source) => path.basename(source) !== 'node_modules' });
            // Shared by the whole tier: an import map shadows the bundler and an
            // undeclared package fails the build.
            const indexPath = path.join(tmpRoot, 'index.html');
            await fsp.writeFile(indexPath, (await fsp.readFile(indexPath, 'utf-8')).replace('<head>', '<head><script type="importmap">{"imports":{}}</script>'));
            await fsp.writeFile(path.join(tmpRoot, 'src', 'extra.js'), '// @ts-check\nimport { nanoid } from "nanoid";\nexport const id = nanoid();\n');
            // Per scaffold: the one correctness rule its own module enforces.
            const perScaffold: Record<string, { file: string; source: string; code: string }> = {
              'scaffold-2d-platformer': { file: 'src/extra.js', source: '// @ts-check\nexport class S { preload() { this.load.image("hero", "hero.png"); } }\n', code: 'asset-loader-used' },
              'scaffold-3d-physics': { file: 'src/extra.js', source: '// @ts-check\nexport function tick(world, dt) { world.step(dt); }\n', code: 'variable-physics-step' },
              'scaffold-3d-tps': { file: 'src/extra.js', source: '// @ts-check\nexport function tick(world, dt) { world.step(dt); }\n', code: 'variable-physics-step' },
              'scaffold-3d-terrain': { file: 'src/noise.js', source: '// @ts-check\nexport function terrainHeight() { return Math.random(); }\n', code: 'unseeded-terrain' },
              'scaffold-3d-voxel': { file: 'src/world.js', source: '// @ts-check\nexport function isSolid() { return Math.random() > 0.5; }\n', code: 'unseeded-terrain' },
            };
            const own = perScaffold[scaffoldId];
            expect(own, `add a mutation case for ${scaffoldId}`).toBeDefined();
            await fsp.appendFile(path.join(tmpRoot, own.file), own.source);

            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'importmap-in-vite-tier', file: 'index.html' }),
              expect.objectContaining({ code: 'undeclared-import', file: 'src/extra.js', message: expect.stringContaining('nanoid') }),
              expect.objectContaining({ code: own.code }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (manifest.framework === 'threejs-vanilla') {
        it('codebase:check keeps three resolving through the local import map', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-importmap-`));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            const indexPath = path.join(tmpRoot, 'index.html');
            const html = await fsp.readFile(indexPath, 'utf-8');
            await fsp.writeFile(indexPath, html.replace(/"three":\s*"[^"]+"/, '"three": "https://unpkg.com/three/build/three.module.js"'));
            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'extra.js'),
              '// @ts-check\nimport { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";\nexport const loader = new GLTFLoader();\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'import-map-cdn', file: 'index.html' }),
              expect.objectContaining({ code: 'bare-import', file: 'src/extra.js', message: expect.stringContaining('three/addons/loaders/GLTFLoader.js') }),
            ]));

            await fsp.rm(path.join(tmpRoot, 'vendor', 'three.core.js'));
            const vendored = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(JSON.parse(vendored.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'missing-vendored-three-core' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (scaffoldId === 'scaffold-2d-shooter') {
        it('codebase:check rejects assets, libraries and a second loop in the hand-rolled canvas game', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-2d-shooter-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.mkdir(path.join(tmpRoot, 'assets'), { recursive: true });
            await fsp.writeFile(path.join(tmpRoot, 'assets', 'ship.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
            await fsp.writeFile(
              path.join(tmpRoot, 'src', 'extra.js'),
              '// @ts-check\nimport { x } from "lodash";\nimport { y } from "https://esm.sh/zustand";\nsetInterval(() => { x; y; }, 16);\n',
            );
            const result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(result.status).toBe(1);
            const report = JSON.parse(result.stdout);
            expect(report.errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'binary-asset', file: 'assets/ship.png' }),
              expect.objectContaining({ code: 'bare-import', file: 'src/extra.js', message: expect.stringContaining('lodash') }),
              expect.objectContaining({ code: 'cdn-import', file: 'src/extra.js', message: expect.stringContaining('esm.sh') }),
            ]));
            expect(report.warnings).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'competing-loop', file: 'src/extra.js' }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      if (scaffoldId === 'scaffold-vanilla-minimal') {
        it('codebase:check keeps the minimal app buildless and browser-resolvable, and only warns on untyped modules', async () => {
          const { spawnSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'scaffold-vanilla-minimal-'));
          try {
            await fsp.cp(scaffoldRoot, tmpRoot, { recursive: true });
            await fsp.writeFile(path.join(tmpRoot, 'untyped.js'), 'export const x = 1;\n');
            let result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(result.status, result.stderr).toBe(0);
            expect(JSON.parse(result.stdout).warnings).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'missing-ts-check', file: 'untyped.js' }),
            ]));

            await fsp.writeFile(path.join(tmpRoot, 'vite.config.js'), 'export default {};\n');
            await fsp.writeFile(path.join(tmpRoot, 'app.js'), '// @ts-check\nimport confetti from "canvas-confetti";\nconfetti();\n');
            result = spawnSync('node', ['.codebase/codebase-check.mjs', '--json'], { cwd: tmpRoot, encoding: 'utf-8', timeout: 30_000 });
            expect(result.status).toBe(1);
            expect(JSON.parse(result.stdout).errors).toEqual(expect.arrayContaining([
              expect.objectContaining({ code: 'vanilla-build-config', file: 'vite.config.js' }),
              expect.objectContaining({ code: 'bare-import', file: 'app.js', message: expect.stringContaining('canvas-confetti') }),
            ]));
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        });
      }

      it('protectedPathGuard loads a non-empty set for this scaffold', async () => {
        const protectedSet = await loadProtectedPaths({
          projectRoot: scaffoldRoot,
          scaffoldId,
        });
        expect(protectedSet.size).toBeGreaterThan(0);
        // Universal protections must always be present.
        expect(protectedSet.has('package.json')).toBe(true);
        expect(protectedSet.has('RULES.md')).toBe(true);
      });

      it('manifest.entryFiles are all in the protected-path set', async () => {
        const protectedSet = await loadProtectedPaths({
          projectRoot: scaffoldRoot,
          scaffoldId,
        });
        const missing: string[] = [];
        for (const entry of manifest.entryFiles) {
          const isCovered =
            protectedSet.has(entry) ||
            // The protection set may use brace patterns or universal
            // catch-alls (e.g. `package.json`); a literal entry that
            // matches any of those is fine.
            [...protectedSet].some((p: string) => p === entry);
          if (!isCovered) missing.push(entry);
        }
        expect(missing, `entryFiles not in protected set: ${missing.join(', ')}`).toEqual([]);
      });

      // ── Lint verification (always-on; fast) ──────────────────────────
      // A scaffold whose own linter fails out of the box poisons every
      // project cloned from it: the agent inherits a broken lint baseline
      // and spends turns chasing pre-existing errors. Run lint on every
      // CI pass — it's typically <10s per scaffold.
      if (manifest.lintCommand && !manifest.knownFlaky && (!manifest.needsInstall || RUN_BUILDS)) {
        it('lint passes in a fresh copy', async () => {
          const { execSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-lint-`));
          try {
            execSync(`cp -R "${scaffoldRoot}/." "${tmpRoot}"`, { stdio: 'pipe' });
            // Dependency-backed scaffolds run this only in the opt-in
            // smoke mode; their clean-clone contract requires install.
            if (manifest.needsInstall) {
              execSync(
                'npm ci --no-audit --no-fund --ignore-scripts --legacy-peer-deps --include=dev',
                { cwd: tmpRoot, stdio: 'pipe', timeout: 300_000 },
              );
            }
            const lintOutput = execSync(manifest.lintCommand, {
              cwd: tmpRoot,
              stdio: 'pipe',
              env: {
                ...process.env,
                CI: '1',
                NEXT_TELEMETRY_DISABLED: '1',
              },
              timeout: 120_000,
            });
            // Some linters print warnings on stderr even at exit 0; we
            // only assert the command succeeded (non-zero exit throws).
            expect(lintOutput).toBeTruthy();
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        }, 180_000);
      }

      // ── Optional build verification (env-gated, slow) ────────────────
      if (RUN_BUILDS && manifest.buildCommand && !manifest.knownFlaky) {
        it('npm run build succeeds in a fresh copy', async () => {
          const { execSync } = await import('child_process');
          const os = await import('os');
          const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `${scaffoldId}-smoke-`));
          try {
            // Reflink-fast copy if available, fall back to cp -R.
            execSync(`cp -R "${scaffoldRoot}/." "${tmpRoot}"`, { stdio: 'pipe' });
            if (manifest.needsInstall) {
              execSync(
                'npm ci --no-audit --no-fund --ignore-scripts --legacy-peer-deps --include=dev',
                { cwd: tmpRoot, stdio: 'pipe', timeout: 300_000 },
              );
            }
            const buildOutput = execSync(manifest.buildCommand, {
              cwd: tmpRoot,
              stdio: 'pipe',
              env: {
                ...process.env,
                CI: '1',
                NEXT_TELEMETRY_DISABLED: '1',
                // Stub keys a scaffold may reference at module load. The
                // build doesn't need a working LLM, just for an env check
                // not to throw at import time on poorly-isolated scaffolds.
                OPENAI_API_KEY: process.env.OPENAI_API_KEY || 'sk-test-stub',
              },
              timeout: 300_000,
            });
            expect(buildOutput).toBeTruthy();
            if (manifest.buildOutput) {
              const out = path.join(tmpRoot, manifest.buildOutput);
              const stat = await fsp.stat(out);
              expect(stat.isDirectory()).toBe(true);
            }
          } finally {
            await fsp.rm(tmpRoot, { recursive: true, force: true });
          }
        }, 360_000);
      }
    });
  }
});
