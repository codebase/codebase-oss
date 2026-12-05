import { afterEach, describe, expect, it } from 'vitest';
import fs from 'fs-extra';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

const backend = fileURLToPath(new URL('..', import.meta.url));
const cleanup: string[] = [];

afterEach(async () => {
  for (const root of cleanup.splice(0)) await fs.remove(root);
});

describe('gallery service under the production Node runtime', () => {
  for (const layout of ['source', 'compiled']) {
    it(`publishes and reads through real Convex references from the ${layout} layout`, async () => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-runtime-'));
      cleanup.push(root);
      const web = path.join(root, 'web');
      const runtime = path.join(web, 'backend', layout === 'compiled' ? 'dist' : '');
      const project = path.join(root, 'generated-projects', 'owner', 'demo');
      await fs.outputJson(path.join(root, 'package.json'), { type: 'module' });
      await fs.ensureDir(web);
      await fs.symlink(path.join(backend, 'node_modules'), path.join(web, 'node_modules'), 'dir');
      await fs.copy(path.join(backend, '../convex/_generated/api.js'), path.join(web, 'convex/_generated/api.js'));
      if (layout === 'compiled') {
        await fs.ensureDir(runtime);
        await fs.symlink('../../convex', path.join(runtime, 'convex'), 'dir');
      }
      const source = await fs.readFile(path.join(backend, 'services/galleryService.js'), 'utf8');
      const emitted = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, allowJs: true },
        fileName: 'galleryService.js',
      }).outputText;
      await fs.outputFile(path.join(runtime, 'services/galleryService.js'), layout === 'compiled' ? emitted : source);
      // Pure path helpers the service imports for its ownership check.
      await fs.copy(path.join(backend, 'lib/projectPaths.js'), path.join(runtime, 'lib/projectPaths.js'));
      await fs.outputFile(path.join(project, 'index.html'), '<h1>Public demo</h1>');
      await fs.outputFile(path.join(project, '.env'), 'PRIVATE_FIXTURE=never-publish');
      await fs.outputFile(path.join(project, 'CONVERSATION.md'), 'private fixture conversation');
      await fs.outputJson(path.join(project, '.codebase-metadata.json'), { userId: 'owner', published: false });

      // Only external effects are stubbed. Node resolves the emitted service and
      // the real Convex SDK without Vitest's module resolver or generated-API mock.
      await fs.outputFile(path.join(runtime, 'lib/logger.js'), `
        export const createLogger = () => ({ info() {}, warn() {}, error() {} });
      `);
      await fs.outputFile(path.join(runtime, 'services/projectService.js'), `
        import path from 'node:path';
        export const projectService = {
          baseOutputDir: ${JSON.stringify(path.join(root, 'generated-projects'))},
          async getProject() { return { id: 'demo', userId: 'owner', name: 'Demo', path: ${JSON.stringify(project)} }; },
          toRelativePath(value) { return path.relative(this.baseOutputDir, value); },
        };
      `);
      await fs.outputFile(path.join(runtime, 'lib/metadata.js'), `
        import fs from 'fs-extra';
        import path from 'node:path';
        export const readMetadata = dir => fs.readJson(path.join(dir, '.codebase-metadata.json'));
        export const writeMetadata = (dir, value) => fs.writeJson(path.join(dir, '.codebase-metadata.json'), value);
      `);
      await fs.outputFile(path.join(runtime, 'services/sastScanner.js'), `
        export const scan = () => ({ findings: [] });
        export const hasCritical = () => false;
      `);
      await fs.outputFile(path.join(runtime, 'services/securityScanService.js'), `
        export const scanProject = async () => ({ score: 'pass', findings: [], summary: { total: 0 } });
      `);
      await fs.outputFile(path.join(runtime, 'lib/convexClient.js'), `
        import { getFunctionName } from 'convex/server';
        export const calls = [];
        let failure = null;
        export const setFailure = value => { failure = value; };
        export async function convexMutation(ref, args) {
          const name = getFunctionName(ref);
          calls.push({ kind: 'mutation', name, args });
          if (failure === 'throw') throw new Error('Convex request failed');
          return failure === 'no-ack' ? null : 'published-row';
        }
        export async function convexQuery(ref, args) {
          const name = getFunctionName(ref);
          calls.push({ kind: 'query', name, args });
          if (name === 'gallery:list') return [{ projectId: 'demo' }];
          if (name === 'gallery:getPublishStatus') return { isPublished: true };
          return { projectId: 'demo' };
        }
      `);
      await fs.outputFile(path.join(runtime, 'check.mjs'), `
        import assert from 'node:assert/strict';
        import fs from 'fs-extra';
        import * as gallery from './services/galleryService.js';
        import { calls, setFailure } from './lib/convexClient.js';
        import { readMetadata } from './lib/metadata.js';
        const project = ${JSON.stringify(project)};
        const options = { title: 'Demo', description: 'Public fixture', tags: [] };
        await assert.rejects(gallery.publishProject('stranger', 'demo', options), /Not your project/);
        assert.equal(calls.length, 0);
        const result = await gallery.publishProject('owner', 'demo', options);
        assert.equal(result.projectId, 'demo');
        assert.equal(calls[0].name, 'gallery:publish');
        assert.equal(calls[0].args.userId, 'owner');
        assert.equal((await readMetadata(project)).published, true);
        assert.equal(await fs.pathExists(result.snapshotDir + '/.env'), false);
        assert.equal(await fs.pathExists(result.snapshotDir + '/CONVERSATION.md'), false);
        assert.match(await fs.readFile(result.snapshotDir + '/index.html', 'utf8'), /Public demo/);
        assert.equal((await gallery.listGallery()).total, 1);
        assert.equal((await gallery.getPublishStatus('demo')).isPublished, true);
        assert.equal((await gallery.getPublishedProject('demo')).projectId, 'demo');
        assert.ok(calls.some(call => call.name === 'gallery:incrementViewCount'));
        const mutations = calls.filter(call => call.kind === 'mutation').length;
        assert.equal((await gallery.findPublishedProject('demo')).projectId, 'demo');
        assert.equal(calls.filter(call => call.kind === 'mutation').length, mutations);
        await gallery.unpublishProject('owner', 'demo');
        assert.equal((await readMetadata(project)).published, false);
        assert.equal(calls.at(-1).name, 'gallery:unpublish');
        setFailure('no-ack');
        await assert.rejects(gallery.publishProject('owner', 'demo', options), /did not create or update/);
        assert.equal((await readMetadata(project)).published, false);
        setFailure('throw');
        await assert.rejects(gallery.publishProject('owner', 'demo', options), /Convex request failed/);
        assert.equal((await readMetadata(project)).published, false);
        console.log('gallery-runtime-pass');
      `);
      const output = execFileSync(process.execPath, [path.join(runtime, 'check.mjs')], {
        encoding: 'utf8', timeout: 15_000,
      });
      expect(output).toContain('gallery-runtime-pass');
    });
  }
});
