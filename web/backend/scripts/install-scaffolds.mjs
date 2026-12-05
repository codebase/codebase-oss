#!/usr/bin/env node
/**
 * Install node_modules for every scaffold under web/scaffolding/*.
 *
 * Run once after a fresh clone, or whenever a scaffold's package.json
 * changes. Scaffolds ship their deps pre-baked so user builds don't
 * pay `npm install` latency on every project create (feature-workspace-
 * optimization.md §2). If these aren't installed, the agent loops on
 * missing packages — see 2026-04-23 post-mortem on the Qwen shell
 * thrash that turned out to be a scaffold-install bug.
 *
 * Usage: `node backend/scripts/install-scaffolds.mjs`
 */
import { readdir, stat, access } from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const scaffoldingDir = path.resolve(__dirname, '../../scaffolding');

function run(cmd, args, cwd) {
  return new Promise((resolve) => {
    const started = Date.now();
    const proc = spawn(cmd, args, { cwd, stdio: 'pipe' });
    let stderr = '';
    proc.stderr.on('data', (chunk) => { stderr += chunk.toString(); });
    proc.on('close', (code) => {
      resolve({ code, ms: Date.now() - started, stderr });
    });
  });
}

async function main() {
  const entries = await readdir(scaffoldingDir);
  const scaffolds = [];
  for (const entry of entries) {
    const dir = path.join(scaffoldingDir, entry);
    const st = await stat(dir);
    if (!st.isDirectory()) continue;
    const pkgJson = path.join(dir, 'package.json');
    try {
      await access(pkgJson);
      scaffolds.push({ name: entry, dir });
    } catch {
      console.log(`- ${entry}: no package.json, skipping`);
    }
  }

  console.log(`\nInstalling deps for ${scaffolds.length} scaffold(s) in parallel…\n`);
  const results = await Promise.all(
    scaffolds.map(async ({ name, dir }) => {
      const { code, ms, stderr } = await run('npm', ['install', '--no-audit', '--no-fund'], dir);
      return { name, code, ms, stderr };
    }),
  );

  console.log('\nResults:');
  let failed = 0;
  for (const r of results) {
    const emoji = r.code === 0 ? '✓' : '✗';
    console.log(`  ${emoji} ${r.name.padEnd(20)} ${r.code === 0 ? `${r.ms}ms` : `exit ${r.code}`}`);
    if (r.code !== 0) {
      failed += 1;
      console.log(`    ${r.stderr.slice(-300)}`);
    }
  }
  console.log('');
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error('install-scaffolds failed:', err);
  process.exit(1);
});
