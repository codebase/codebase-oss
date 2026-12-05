/**
 * scaffold-base carries a copy of the base-kit client (ABIs, addresses,
 * helpers) so generated apps never import from contracts/. The copy must be
 * the one the sync script produces, or an app would ship stale ABIs or the
 * wrong `deployed` flags after the founder deploys.
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const script = path.join(repoRoot, 'contracts', 'base-kit', 'scripts', 'sync-scaffold-client.mjs');

describe('base-kit client → scaffold-base sync', () => {
  it('lib/onchain/kit matches contracts/base-kit/client', () => {
    const result = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf-8', timeout: 30_000 });
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain('up to date');
  });
});
