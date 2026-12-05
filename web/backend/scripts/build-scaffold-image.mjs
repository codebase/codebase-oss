#!/usr/bin/env node
/**
 * Trusted job: bake a per-scaffold warm build image.
 *
 *   node scripts/build-scaffold-image.mjs <scaffold-dir> <image-tag>
 *   node scripts/build-scaffold-image.mjs ../../scaffolding/scaffold-react \
 *        codebase-build-sandbox:scaffold-react-v1
 *
 * Builds Dockerfile.build-scaffold with the scaffold directory as context,
 * baking that scaffold's npm cache into /opt/npm-seed-cache. Enable per
 * scaffold via SANDBOX_SCAFFOLD_IMAGES, e.g.:
 *
 *   SANDBOX_SCAFFOLD_IMAGES='{"scaffold-react":"codebase-build-sandbox:scaffold-react-v1"}'
 *
 * Re-run whenever a scaffold's lockfile changes (CI hook belongs to the
 * worker-pool provisioning work, code-productionbuilds-004).
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DOCKERFILE = path.resolve(__dirname, '../docker/Dockerfile.build-scaffold');

const [scaffoldDirArg, imageTag] = process.argv.slice(2);
if (!scaffoldDirArg || !imageTag) {
  console.error('usage: build-scaffold-image.mjs <scaffold-dir> <image-tag>');
  process.exit(1);
}

const scaffoldDir = path.resolve(scaffoldDirArg);
if (!existsSync(path.join(scaffoldDir, 'package.json'))) {
  console.error(`no package.json in ${scaffoldDir} — not a scaffold directory`);
  process.exit(1);
}

console.log(`Baking ${imageTag} from ${scaffoldDir} ...`);
execFileSync(
  'docker',
  [
    'build',
    '--build-arg', `BASE_IMAGE=${process.env.BUILDER_IMAGE || 'codebase-build-sandbox:latest'}`,
    '-t', imageTag,
    '-f', DOCKERFILE,
    scaffoldDir,
  ],
  { stdio: 'inherit' },
);
console.log(`Done. Enable with SANDBOX_SCAFFOLD_IMAGES entry for this scaffold -> ${imageTag}`);
