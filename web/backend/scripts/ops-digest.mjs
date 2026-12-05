#!/usr/bin/env node
/**
 * Weekly ops digest by hand.
 *
 *   node scripts/ops-digest.mjs --dry-run          # print the payload (default)
 *   node scripts/ops-digest.mjs --send             # post to Discord (honours the weekly lock)
 *   node scripts/ops-digest.mjs --send --force     # post even if this week already went
 *   node scripts/ops-digest.mjs --now=2026-11-02T09:00:00Z
 *
 * Builds the payload through services/opsDigest.js, the same path the
 * scheduler runs, so what you see here is what Monday posts.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export function parseArgs(argv) {
  const opts = { mode: 'dry-run', force: false, now: undefined };
  for (const arg of argv) {
    if (arg === '--send') opts.mode = 'send';
    else if (arg === '--dry-run') opts.mode = 'dry-run';
    else if (arg === '--force') opts.force = true;
    else if (arg.startsWith('--now=')) {
      const ms = Date.parse(arg.slice('--now='.length));
      if (Number.isNaN(ms)) throw new Error(`--now must be an ISO timestamp, got "${arg}"`);
      opts.now = ms;
    } else throw new Error(`unknown argument "${arg}"`);
  }
  return opts;
}

/** @returns {Promise<number>} process exit code */
export async function main(argv, { run, stdout = process.stdout, stderr = process.stderr } = {}) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    stderr.write(`${err.message}\n`);
    return 2;
  }
  const result = await run(opts);
  if (opts.mode === 'dry-run') {
    stdout.write(`${JSON.stringify({ embed: result.embed, digest: result.digest, lockKey: result.lockKey }, null, 2)}\n`);
    return 0;
  }
  stdout.write(`${JSON.stringify({ sent: result.sent, reason: result.reason ?? null, lockKey: result.lockKey })}\n`);
  return result.sent ? 0 : 1;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const { runOpsDigest } = await import('../services/opsDigest.js');
  try {
    process.exitCode = await main(process.argv.slice(2), { run: runOpsDigest });
  } catch (err) {
    process.stderr.write(`ops-digest: ${err?.message || err}\n`);
    process.exitCode = 1;
  }
}
