/**
 * Every Base special case in the engine keys on isBaseScaffold(), the one
 * helper in services/scaffoldResolver.js. The former `scaffold-base-*` id
 * prefix must not come back: the directories are gone, and a prefix test
 * would silently accept ids that no longer exist.
 */
import { describe, expect, it } from 'vitest';
import { promises as fsp } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// @ts-expect-error JS module imported into TS test
import { BASE_SCAFFOLD, isBaseScaffold } from '../services/scaffoldResolver.js';
// @ts-expect-error JS module imported into TS test
import { projectTypeForScaffold } from '../services/projectService.js';
// @ts-expect-error JS module imported into TS test
import { loadProtectedPaths } from '../agent/protectedPathGuard.js';
// @ts-expect-error JS module imported into TS test
import { imageServingStyleFor } from '../agent/build/imageAssetPaths.js';
// @ts-expect-error JS module imported into TS test
import { placeholderAssetFor } from '../agent/imagePlaceholder.js';

const RETIRED = ['scaffold-base-finance', 'scaffold-base-game', 'scaffold-base-mint', 'scaffold-base-social'];
const BACKEND = path.resolve(__dirname, '..');

describe('the engine keys Base behaviour on isBaseScaffold', () => {
  it('names one Base scaffold and rejects the retired ids', () => {
    expect(BASE_SCAFFOLD).toBe('scaffold-base');
    expect(isBaseScaffold('scaffold-base')).toBe(true);
    for (const id of RETIRED) expect(isBaseScaffold(id), id).toBe(false);
    expect(isBaseScaffold(undefined)).toBe(false);
  });

  it('types the Base scaffold as a Next.js project and nothing else as Base', () => {
    expect(projectTypeForScaffold('scaffold-base')).toBe('nextjs');
    for (const id of RETIRED) {
      expect(projectTypeForScaffold(id), id).toBeNull();
    }
  });

  it('protects the wallet plumbing and Next essentials for the Base scaffold only', async () => {
    const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'base-guard-'));
    try {
      const base = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-base' });
      for (const p of ['lib/web3/config.ts', 'app/providers.tsx', 'app/ConnectWallet.tsx', 'app/layout.tsx']) {
        expect(base.has(p), p).toBe(true);
      }
      const retired = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-base-finance' });
      expect(retired.has('lib/web3/config.ts')).toBe(false);
    } finally {
      await fsp.rm(dir, { recursive: true, force: true });
    }
  });

  it('serves images the Next way and uses the public placeholder for the Base scaffold', () => {
    expect(imageServingStyleFor('scaffold-base')).toBe('next');
    expect(placeholderAssetFor('scaffold-base')?.src).toBe('/images/placeholder.svg');
  });

  it('leaves no id-prefix test for Base anywhere in the backend source', () => {
    // git grep exits 1 when nothing matches, which is the outcome we want.
    let hits = '';
    try {
      hits = execFileSync(
        'git',
        ['grep', '-l', '-e', "startsWith('scaffold-base-')", '-e', 'startsWith("scaffold-base-")', '--', '.', ':!tests/**'],
        { cwd: BACKEND, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] },
      ).trim();
    } catch (err) {
      if ((err as { status?: number }).status !== 1) throw err;
    }
    expect(hits).toBe('');
  });
});
