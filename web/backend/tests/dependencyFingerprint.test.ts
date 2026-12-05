import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// @ts-expect-error — plain JS module
import {
  computeDependencyFingerprint,
  readStoredDependencyFingerprint,
  shouldInstallDependencies,
  writeDependencyFingerprint,
} from '../services/dependencyFingerprint.js';

let tempDir: string;

beforeEach(async () => {
  tempDir = path.join(os.tmpdir(), `codebase-deps-fingerprint-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(tempDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
});

async function writePkg(deps: Record<string, string> = {}) {
  await fs.writeFile(
    path.join(tempDir, 'package.json'),
    JSON.stringify({ name: 'fixture', version: '0.0.0', dependencies: deps }, null, 2),
  );
}

async function writePkgWithSections(pkg: Record<string, unknown>) {
  await fs.writeFile(
    path.join(tempDir, 'package.json'),
    JSON.stringify({ name: 'fixture', version: '0.0.0', ...pkg }, null, 2),
  );
}

describe('dependencyFingerprint', () => {
  it('returns null when there is no package.json', async () => {
    await expect(computeDependencyFingerprint(tempDir)).resolves.toBeNull();
    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(false);
  });

  it('skips install when package.json has no installable dependencies', async () => {
    await writePkg();

    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(false);
  });

  it('skips install when node_modules exists and the fingerprint is unchanged', async () => {
    await writePkg({ react: '^19.0.0' });
    await fs.mkdir(path.join(tempDir, 'node_modules/react'), { recursive: true });
    const fingerprint = await writeDependencyFingerprint(tempDir, { source: 'scaffold' });

    await expect(readStoredDependencyFingerprint(tempDir)).resolves.toBe(fingerprint);
    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(false);
  });

  it('requires install when package.json changes after the stored fingerprint', async () => {
    await writePkg({ react: '^19.0.0' });
    await fs.mkdir(path.join(tempDir, 'node_modules/react'), { recursive: true });
    await writeDependencyFingerprint(tempDir, { source: 'scaffold' });

    await writePkg({ react: '^19.0.0', zod: '^4.0.0' });

    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(true);
  });

  it('requires install when package.json exists but node_modules is missing', async () => {
    await writePkg({ react: '^19.0.0' });
    await writeDependencyFingerprint(tempDir, { source: 'scaffold' });

    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(true);
  });

  it('requires install when a declared dependency is missing despite an unchanged fingerprint', async () => {
    await writePkg({ react: '^19.0.0', zod: '^4.0.0' });
    await fs.mkdir(path.join(tempDir, 'node_modules/react'), { recursive: true });
    await writeDependencyFingerprint(tempDir, { source: 'scaffold' });

    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(true);
  });

  it('requires install when a scoped devDependency is missing from node_modules', async () => {
    await writePkgWithSections({
      dependencies: { svelte: '^5.0.0' },
      devDependencies: { '@sveltejs/vite-plugin-svelte': '^4.0.0', vite: '^6.0.0' },
    });
    await fs.mkdir(path.join(tempDir, 'node_modules/svelte'), { recursive: true });
    await fs.mkdir(path.join(tempDir, 'node_modules/vite'), { recursive: true });
    await fs.mkdir(path.join(tempDir, 'node_modules/@sveltejs'), { recursive: true });
    await writeDependencyFingerprint(tempDir, { source: 'scaffold' });

    await expect(shouldInstallDependencies(tempDir)).resolves.toBe(true);
  });
});
