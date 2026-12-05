/**
 * buildSandbox — Unit Tests
 *
 * Covers the security-critical contract of the build sandbox without
 * requiring Docker on the test runner:
 *   - SANDBOX_ENABLED=false forces the stripped-env local fallback
 *   - The local fallback strips host env vars (no .env.local leak)
 *   - npm install in the fallback uses --ignore-scripts
 *   - The fallback respects BUILD_TIMEOUT
 *   - Build failures surface as { success: false, error }
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'fs/promises';
import path from 'path';
import os from 'os';

let tempDir: string;
let envBackup: NodeJS.ProcessEnv;

beforeEach(async () => {
  tempDir = path.join(os.tmpdir(), `codebase-buildsandbox-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  await fs.mkdir(tempDir, { recursive: true });
  envBackup = { ...process.env };
  // Force the local fallback path so tests never touch Docker.
  process.env.SANDBOX_ENABLED = 'false';
  // Prove the fallback does NOT leak this — it must not appear in any
  // child-process env we inspect.
  process.env.FAKE_SECRET_FOR_TEST = 'do-not-leak';
});

afterEach(async () => {
  process.env = envBackup;
  await fs.rm(tempDir, { recursive: true, force: true });
  vi.resetModules();
});

async function writePkg(scripts: Record<string, string> = {}) {
  await fs.writeFile(
    path.join(tempDir, 'package.json'),
    JSON.stringify({ name: 'sandbox-fixture', version: '0.0.0', scripts }, null, 2),
  );
}

describe('buildSandbox.buildProject — local fallback (SANDBOX_ENABLED=false)', () => {
  it('refuses host dependency preparation in production before npm can write anything', async () => {
    process.env.NODE_ENV = 'production';
    process.env.ALLOW_HOST_BUILD = '0';
    await writePkg();
    const { prepareProjectDependencies } = await import('../services/buildSandbox.js');

    await expect(prepareProjectDependencies(tempDir)).rejects.toThrow('Docker is required in production');
    await expect(fs.access(path.join(tempDir, 'node_modules'))).rejects.toThrow();
    await expect(fs.access(path.join(tempDir, 'package-lock.json'))).rejects.toThrow();
  });

  it('copies publish source without live preview or dependency artifacts', async () => {
    await fs.mkdir(path.join(tempDir, 'app'), { recursive: true });
    await fs.mkdir(path.join(tempDir, '.codebase'), { recursive: true });
    for (const excluded of ['node_modules', '.next', 'out', 'dist', '.git']) {
      await fs.mkdir(path.join(tempDir, excluded), { recursive: true });
      await fs.writeFile(path.join(tempDir, excluded, 'stale.txt'), excluded);
    }
    await fs.writeFile(path.join(tempDir, 'app', 'page.tsx'), 'export default function Page() {}');
    await fs.writeFile(path.join(tempDir, '.codebase', 'scaffold-manifest.json'), '{}');

    const {
      createIsolatedPublishWorkspace,
      removeIsolatedPublishWorkspace,
    } = await import('../services/buildSandbox.js');
    const publishDir = await createIsolatedPublishWorkspace(tempDir);

    await expect(fs.readFile(path.join(publishDir, 'app', 'page.tsx'), 'utf-8'))
      .resolves.toContain('function Page');
    await expect(fs.access(path.join(publishDir, '.codebase', 'scaffold-manifest.json')))
      .resolves.toBeUndefined();
    for (const excluded of ['node_modules', '.next', 'out', 'dist', '.git']) {
      await expect(fs.access(path.join(publishDir, excluded))).rejects.toThrow();
    }

    await removeIsolatedPublishWorkspace(publishDir);
    await expect(fs.access(publishDir)).rejects.toThrow();
  });

  it('uses npm ci for a fresh lockfile clone and verifies direct dependencies', async () => {
    await writePkg();
    await fs.writeFile(path.join(tempDir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    const { dependencyInstallCommand } = await import('../services/buildSandbox.js');

    const command = await dependencyInstallCommand(tempDir);

    expect(command).toMatch(/^npm ci /);
    expect(command).toContain('npm ls --depth=0 --include=dev');
  });

  it('uses npm install when an installed tree exists so package changes can update the lock', async () => {
    await writePkg();
    await fs.writeFile(path.join(tempDir, 'package-lock.json'), '{"lockfileVersion":3}\n');
    await fs.mkdir(path.join(tempDir, 'node_modules'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'node_modules', '.package-lock.json'), '{"lockfileVersion":3}\n');
    const { dependencyInstallCommand } = await import('../services/buildSandbox.js');

    const command = await dependencyInstallCommand(tempDir);

    expect(command).toMatch(/^npm install /);
    expect(command).toContain('npm ls --depth=0 --include=dev');
  });

  it('prepares declared dependencies before the model-facing build phase', async () => {
    await fs.mkdir(path.join(tempDir, 'fixture-dep'), { recursive: true });
    await fs.writeFile(
      path.join(tempDir, 'fixture-dep', 'package.json'),
      JSON.stringify({ name: 'fixture-dep', version: '1.0.0' }),
    );
    await fs.writeFile(
      path.join(tempDir, 'package.json'),
      JSON.stringify({ name: 'sandbox-fixture', version: '0.0.0', dependencies: { 'fixture-dep': 'file:./fixture-dep' } }),
    );

    const { prepareProjectDependencies } = await import('../services/buildSandbox.js');
    const result = await prepareProjectDependencies(tempDir, { sessionId: 'unit' });

    expect(result.success).toBe(true);
    await expect(fs.access(path.join(tempDir, 'node_modules', 'fixture-dep', 'package.json'))).resolves.toBeUndefined();
  });

  it('returns { success: true } when npm run build exits 0', async () => {
    await writePkg({ build: 'node -e "process.exit(0)"' });
    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, { sessionId: 'unit' });
    expect(result.success).toBe(true);
    expect(typeof result.duration).toBe('number');
  });

  it('returns { success: false, error } when npm run build exits non-zero', async () => {
    await writePkg({ build: 'node -e "console.error(\'boom\'); process.exit(1)"' });
    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, { sessionId: 'unit' });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/boom|exit|Command failed/i);
  });

  it('runs codebase:check in strict mode before npm run build', async () => {
    await fs.mkdir(path.join(tempDir, '.codebase'), { recursive: true });
    await fs.writeFile(
      path.join(tempDir, '.codebase', 'codebase-check.mjs'),
      [
        "import { writeFileSync } from 'node:fs';",
        "writeFileSync('check-env.txt', process.env.CODEBASE_CHECK_STRICT || 'missing');",
        "console.error('scaffold drift');",
        'process.exit(1);',
      ].join('\n'),
    );
    await writePkg({
      'codebase:check': 'node .codebase/codebase-check.mjs',
      build: 'node -e "require(\'fs\').writeFileSync(\'built.txt\', \'built\')"',
    });

    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, { sessionId: 'unit' });

    expect(result.success).toBe(false);
    expect(String(result.error)).toContain('scaffold drift');
    expect(await fs.readFile(path.join(tempDir, 'check-env.txt'), 'utf-8')).toBe('1');
    await expect(fs.access(path.join(tempDir, 'built.txt'))).rejects.toThrow();
  });

  it('skips npm install when dependency fingerprint is unchanged', async () => {
    await writePkg({ build: 'node -e "process.exit(0)"' });
    await fs.mkdir(path.join(tempDir, 'node_modules'), { recursive: true });
    const { writeDependencyFingerprint } = await import('../services/dependencyFingerprint.js');
    await writeDependencyFingerprint(tempDir, { source: 'test' });

    const progress: string[] = [];
    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, {
      sessionId: 'unit',
      onProgress: (message: string) => progress.push(message),
    });

    expect(result.success).toBe(true);
    expect(progress).toContain('Skipping dependency install (fingerprint unchanged)');
    expect(progress).toContain('Project compiled - running final checks...');
    expect(progress).not.toContain('Build complete');
  });

  it('does not leak host env vars to the build script', async () => {
    // The build script (a separate file the package script invokes) writes its
    // env to a file we read back. Going through a separate file avoids fragile
    // inline shell quoting.
    const envDumpPath = path.join(tempDir, 'env.txt');
    await fs.writeFile(
      path.join(tempDir, 'dump-env.cjs'),
      `require('fs').writeFileSync(${JSON.stringify(envDumpPath)}, JSON.stringify(process.env));`,
    );
    await writePkg({ build: 'node dump-env.cjs' });

    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, { sessionId: 'unit' });
    expect(result.success).toBe(true);

    const childEnv = JSON.parse(await fs.readFile(envDumpPath, 'utf-8'));
    expect(childEnv.FAKE_SECRET_FOR_TEST).toBeUndefined();
    // Sanity: the allowlisted vars made it through.
    expect(childEnv.NODE_ENV).toBe('production');
    expect(childEnv.PATH).toBeTruthy();
  });

  it('passes only explicitly public production values to the build script', async () => {
    const envDumpPath = path.join(tempDir, 'public-env.txt');
    await fs.writeFile(
      path.join(tempDir, 'dump-public-env.cjs'),
      `require('fs').writeFileSync(${JSON.stringify(envDumpPath)}, JSON.stringify(process.env));`,
    );
    await writePkg({ build: 'node dump-public-env.cjs' });

    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, {
      sessionId: 'unit',
      buildEnv: {
        NEXT_PUBLIC_BASE_NETWORK: 'mainnet',
        VITE_PUBLIC_LABEL: 'ship-it',
        PRIVATE_KEY: 'must-not-enter-build',
        NODE_OPTIONS: '--inspect',
      },
    });

    expect(result.success).toBe(true);
    const childEnv = JSON.parse(await fs.readFile(envDumpPath, 'utf-8'));
    expect(childEnv.NEXT_PUBLIC_BASE_NETWORK).toBe('mainnet');
    expect(childEnv.VITE_PUBLIC_LABEL).toBe('ship-it');
    expect(childEnv.PRIVATE_KEY).toBeUndefined();
    expect(childEnv.NODE_OPTIONS).toBeUndefined();
  });

  it('removes stale static output before a production build', async () => {
    await fs.mkdir(path.join(tempDir, 'out'), { recursive: true });
    await fs.writeFile(path.join(tempDir, 'out', 'stale.txt'), 'old artifact');
    await writePkg({
      build: 'node -e "require(\'fs\').mkdirSync(\'out\', { recursive: true }); require(\'fs\').writeFileSync(\'out/fresh.txt\', \'fresh artifact\')"',
    });

    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, { sessionId: 'unit', forceProductionBuild: true });

    expect(result.success).toBe(true);
    await expect(fs.access(path.join(tempDir, 'out', 'stale.txt'))).rejects.toThrow();
    await expect(fs.readFile(path.join(tempDir, 'out', 'fresh.txt'), 'utf-8')).resolves.toBe('fresh artifact');
  });

  it('kills the build when it exceeds the timeout', async () => {
    process.env.SANDBOX_BUILD_TIMEOUT_MS = '500';
    await fs.writeFile(
      path.join(tempDir, 'spin.cjs'),
      "setInterval(() => {}, 1000);",
    );
    await writePkg({ build: 'node spin.cjs' });
    const { buildProject } = await import('../services/buildSandbox.js');
    const result = await buildProject(tempDir, { sessionId: 'unit' });
    expect(result.success).toBe(false);
  }, 20_000);
});
