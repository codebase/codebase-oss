import { describe, expect, it } from 'vitest';
import fs from 'fs-extra';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '..', 'curated-gallery');
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');

async function walk(dir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(target));
    else if (entry.isFile()) files.push(target);
  }
  return files;
}

describe('curated gallery apps', () => {
  it('ships five self-contained apps with no private agent artifacts', async () => {
    const apps = (await fs.readdir(ROOT, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory());
    expect(apps).toHaveLength(5);

    for (const app of apps) {
      const dir = path.join(ROOT, app.name);
      await expect(fs.pathExists(path.join(dir, 'index.html'))).resolves.toBe(true);
      const files = await walk(dir);
      expect(files.some((file) => /(?:CONVERSATION|CONTEXT|RULES|AGENTS|\.env|\.codebase)/.test(file)))
        .toBe(false);
      for (const file of files.filter((item) => /\.(?:html|css|js)$/.test(item))) {
        const content = await fs.readFile(file, 'utf8');
        expect(content, path.relative(ROOT, file)).not.toMatch(/https:\/\//);
      }
    }
  });

  it('pins every curated app to persisted snapshot verification and the post-deploy smoke', async () => {
    const appNames = (await fs.readdir(ROOT, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    const seedScript = await fs.readFile(path.join(__dirname, '..', 'scripts', 'seed-curated-gallery.mjs'), 'utf8');
    const smokeScript = await fs.readFile(path.join(REPO_ROOT, 'scripts', 'smoke-test.sh'), 'utf8');

    expect(seedScript).toContain("process.argv.includes('--verify-only')");
    expect(seedScript).toContain('verifySnapshotFile(');
    for (const appName of appNames) {
      expect(seedScript).toContain(`source: '${appName}'`);
    }
    for (const projectId of [
      'showcase-analytics-dashboard',
      'showcase-color-palette',
      'showcase-pixel-runner',
      'showcase-flowsync',
      'showcase-creative-portfolio',
    ]) {
      expect(smokeScript).toContain(projectId);
    }
    expect(smokeScript).toContain('/api/gallery-preview/$PROJECT_ID/index.html');
  });
});
