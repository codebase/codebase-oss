import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  GOLDEN_NIGHTLY_CASE_IDS,
  GOLDEN_RELEASE_CASE_IDS,
} from './gui-golden-journey.mjs';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));

export function parseGoldenSuiteArgs(argv = process.argv.slice(2), env = process.env) {
  const args = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const current = argv[index];
    if (!current?.startsWith('--')) continue;
    const [key, inline] = current.slice(2).split('=', 2);
    if (inline !== undefined) args.set(key, inline);
    else if (argv[index + 1] && !argv[index + 1].startsWith('--')) args.set(key, argv[++index]);
    else args.set(key, 'true');
  }

  const suite = args.get('suite') || env.CODEBASE_GUI_SUITE || 'release';
  if (!['release', 'nightly'].includes(suite)) {
    throw new Error('GUI suite must be release or nightly');
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return {
    suite,
    caseIds: suite === 'release' ? GOLDEN_RELEASE_CASE_IDS : GOLDEN_NIGHTLY_CASE_IDS,
    artifactDir: path.resolve(
      args.get('artifact-dir')
        || env.CODEBASE_GUI_ARTIFACT_DIR
        || path.join('output', 'gui-golden-suite', `${stamp}-${suite}`),
    ),
    baseUrl: args.get('base-url') || env.CODEBASE_GUI_BASE_URL || 'https://dev.codebase.design',
  };
}

async function runCase(options, caseId) {
  const caseDir = path.join(options.artifactDir, caseId);
  const child = spawn(process.execPath, [
    path.join(scriptDir, 'gui-golden-journey.mjs'),
    '--case', caseId,
    '--base-url', options.baseUrl,
    '--artifact-dir', caseDir,
  ], {
    env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const exitCode = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve(signal ? 1 : (code ?? 1)));
  });
  const receiptPath = path.join(caseDir, 'receipt.json');
  let receipt = null;
  try {
    receipt = JSON.parse(await fs.readFile(receiptPath, 'utf8'));
  } catch {
    receipt = { caseId, status: 'failed', error: 'case receipt missing or invalid' };
  }
  return {
    caseId,
    status: receipt.status,
    exitCode,
    initialBuildMs: receipt.timingsMs?.initialBuild ?? null,
    followUpMs: receipt.timingsMs?.followUp ?? null,
    receiptSha256: crypto.createHash('sha256')
      .update(`${JSON.stringify(receipt, null, 2)}\n`)
      .digest('hex'),
  };
}

export async function runGoldenSuite(options) {
  await fs.mkdir(options.artifactDir, { recursive: true });
  const results = [];
  for (const caseId of options.caseIds) {
    results.push(await runCase(options, caseId));
  }
  const aggregate = {
    contractVersion: 1,
    suite: options.suite,
    startedCaseCount: options.caseIds.length,
    passed: results.filter((result) => result.status === 'passed' && result.exitCode === 0).length,
    failed: results.filter((result) => result.status !== 'passed' || result.exitCode !== 0).length,
    results,
    completedAt: new Date().toISOString(),
  };
  const serialized = `${JSON.stringify(aggregate, null, 2)}\n`;
  await fs.writeFile(path.join(options.artifactDir, 'suite-receipt.json'), serialized, { mode: 0o600 });
  return aggregate;
}

async function main() {
  const options = parseGoldenSuiteArgs();
  const result = await runGoldenSuite(options);
  console.log(JSON.stringify({
    suite: result.suite,
    passed: result.passed,
    failed: result.failed,
    artifactDir: options.artifactDir,
  }));
  if (result.failed > 0) process.exitCode = 1;
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
