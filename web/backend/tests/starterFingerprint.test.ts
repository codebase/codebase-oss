/**
 * The untouched-starter gate reads the scaffold's fingerprint, not its copy.
 * Project creation records `starterFiles` hashes; the engine's build gate and
 * live-preview reminder ask the fingerprint which starters are still the
 * scaffold's bytes, and fall back to the copy heuristics only for projects
 * created before fingerprints existed.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// @ts-expect-error JS module imported into TS test
import { STARTER_FINGERPRINT_REL, loadScaffoldManifest, stageScaffold } from '../agent/scaffoldManifest.js';
// @ts-expect-error JS module imported into TS test
import { isUntouchedStarter, untouchedStarterFiles } from '../agent/starterFiles.js';
// @ts-expect-error JS module imported into TS test
import { validateBuild } from '../agent/buildHelpers.js';
// @ts-expect-error JS module imported into TS test
import { createLivePreviewRootReminder } from '../agent/diagnosticsRunner.js';

const APP_IDS = ['scaffold-vanilla', 'scaffold-vanilla-minimal', 'scaffold-react', 'scaffold-next'];
const staged = new Map<string, string>();

beforeAll(async () => {
  for (const id of APP_IDS) staged.set(id, await stageScaffold(id, fs.mkdtempSync(path.join(os.tmpdir(), `${id}-fp-`))));
}, 60_000);

afterAll(() => {
  for (const dir of staged.values()) fs.rmSync(dir, { recursive: true, force: true });
});

const listFiles = (dir: string, rel = ''): Array<{ name: string; path: string; size: number }> =>
  fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules') return [];
    const p = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) return listFiles(dir, p);
    return [{ name: entry.name, path: p, size: fs.statSync(path.join(dir, p)).size }];
  });

describe('starter fingerprint', () => {
  for (const id of APP_IDS) {
    it(`${id}: project creation records every starterFiles entry; editing one clears it`, async () => {
      const dir = staged.get(id)!;
      const manifest = await loadScaffoldManifest(id);
      const recorded = JSON.parse(fs.readFileSync(path.join(dir, STARTER_FINGERPRINT_REL), 'utf8'));
      expect(Object.keys(recorded.files)).toEqual(manifest.starterFiles);
      expect(await untouchedStarterFiles(dir)).toEqual(manifest.starterFiles);

      const copy = await stageScaffold(id, fs.mkdtempSync(path.join(os.tmpdir(), `${id}-fp-edit-`)));
      try {
        const root = path.join(copy, manifest.starterFiles[0]);
        // The same copy, one byte different: the gate reads bytes, not headings.
        fs.appendFileSync(root, '\n');
        expect(await untouchedStarterFiles(copy)).toEqual(manifest.starterFiles.slice(1));
        expect(await isUntouchedStarter(copy, manifest.starterFiles[0])).toBe(false);
        fs.rmSync(root);
        expect(await isUntouchedStarter(copy, manifest.starterFiles[0])).toBe(false);
      } finally {
        fs.rmSync(copy, { recursive: true, force: true });
      }
    });
  }

  it('answers null for a project without a fingerprint so callers keep their legacy heuristic', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-fp-'));
    try {
      expect(await untouchedStarterFiles(dir)).toBeNull();
      expect(await isUntouchedStarter(dir, 'src/App.tsx')).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('build gate reads the fingerprint', () => {
  it('rejects the pristine React root and accepts it once its bytes change, whatever the copy says', async () => {
    const dir = await stageScaffold('scaffold-react', fs.mkdtempSync(path.join(os.tmpdir(), 'react-gate-')));
    try {
      fs.mkdirSync(path.join(dir, 'dist'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'dist', 'index.html'), '<!doctype html><html><body><div id="root"></div></body></html>');
      const pristine = await validateBuild(dir, listFiles(dir), 'built-frontend');
      expect(pristine.valid).toBe(false);
      expect(pristine.warnings).toContain(
        'The default React starter is still the root app — replace src/App.tsx with the requested experience before completing the build',
      );

      // A real product that happens to keep the starter's words is not the starter.
      const app = path.join(dir, 'src', 'App.tsx');
      fs.writeFileSync(app, `${fs.readFileSync(app, 'utf8').replace('Work in progress across the team.', 'Signal Garden: 12 sensors online.')}\n`);
      const edited = await validateBuild(dir, listFiles(dir), 'built-frontend');
      expect(edited.warnings.filter((w: string) => /default React starter/.test(w))).toEqual([]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects the pristine vanilla home page by fingerprint', async () => {
    const dir = staged.get('scaffold-vanilla')!;
    const result = await validateBuild(dir, listFiles(dir), 'static');
    expect(result.warnings).toContain(
      'The default vanilla starter is still the root page — replace src/pages/home.js with the requested experience before completing the build',
    );
  });

  it('the live-preview reminder trusts the fingerprint over the heading text', async () => {
    const dir = await stageScaffold('scaffold-react', fs.mkdtempSync(path.join(os.tmpdir(), 'react-reminder-')));
    try {
      const payload = { tool: 'write_file', paths: ['src/lib/types.ts'], success: true, editBatch: { paths: ['src/lib/types.ts'], index: 0, count: 1, isLast: true } };
      const pristine = createLivePreviewRootReminder({ projectRoot: dir, scaffoldId: 'scaffold-react' });
      expect(await pristine(payload)).toContain('src/App.tsx still renders the default React starter');

      const app = path.join(dir, 'src', 'App.tsx');
      fs.appendFileSync(app, '\n');
      const edited = createLivePreviewRootReminder({ projectRoot: dir, scaffoldId: 'scaffold-react' });
      expect(await edited(payload)).toBeNull();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
