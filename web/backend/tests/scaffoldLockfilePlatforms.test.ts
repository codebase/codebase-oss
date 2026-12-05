/**
 * Scaffold lockfiles must carry the Linux binaries the build sandbox loads.
 *
 * Scaffolds are installed with `npm ci` inside codebase-build-sandbox
 * (node:*-slim, Debian glibc, linux/x64 in production). npm ci installs
 * exactly what the lockfile lists, so a lock generated on a Mac whose
 * optional platform packages were pruned to darwin-only would install
 * rollup/esbuild/lightningcss/@tailwindcss/oxide/@next/swc without a
 * loadable binary and fail only in the sandbox. Every native package that
 * declares a linux glibc variant must have that variant locked and
 * resolvable from where the package sits in the tree.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCAFFOLDING_ROOT = path.resolve(__dirname, '../../scaffolding');

type LockEntry = {
  version?: string;
  os?: string[];
  cpu?: string[];
  libc?: string[];
  optionalDependencies?: Record<string, string>;
};

// The sandbox runs glibc Linux. x64 is the production host; arm64 covers
// arm hosts and local Docker on Apple silicon.
const SANDBOX_TARGETS = ['x64', 'arm64'];

function scaffoldLockfiles(): Array<{ id: string; lock: string }> {
  return readdirSync(SCAFFOLDING_ROOT, { withFileTypes: true })
    .filter((d) => d.isDirectory() && d.name.startsWith('scaffold-'))
    .map((d) => ({ id: d.name, lock: path.join(SCAFFOLDING_ROOT, d.name, 'package-lock.json') }))
    .filter(({ lock }) => existsSync(lock));
}

/** Node module resolution over lockfile keys: nearest node_modules wins. */
function resolveLocked(
  packages: Record<string, LockEntry>,
  fromKey: string,
  name: string,
): string | null {
  let base = fromKey;
  for (;;) {
    const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
    if (packages[candidate]) return candidate;
    if (!base) return null;
    const idx = base.lastIndexOf('/node_modules/');
    base = idx === -1 ? '' : base.slice(0, idx);
  }
}

function isMuslName(name: string): boolean {
  return /musl/i.test(name);
}

/**
 * Optional deps of `parentKey` that are the sandbox's platform binaries,
 * judged by name (lock entries for pruned packages have no os/cpu to read).
 */
function sandboxBinaryNames(optionalDeps: Record<string, string>, cpu: string): string[] {
  const linuxCpu = new RegExp(`[-/]linux-${cpu}(?:-gnu)?$`);
  return Object.keys(optionalDeps).filter((name) => linuxCpu.test(name) && !isMuslName(name));
}

function missingSandboxBinaries(packages: Record<string, LockEntry>): string[] {
  const missing: string[] = [];
  for (const [key, entry] of Object.entries(packages)) {
    if (!key || !entry.optionalDependencies) continue;
    for (const cpu of SANDBOX_TARGETS) {
      for (const name of sandboxBinaryNames(entry.optionalDependencies, cpu)) {
        const resolved = resolveLocked(packages, key, name);
        const locked = resolved ? packages[resolved] : null;
        if (!locked) {
          missing.push(`${key} -> ${name} (not in lockfile)`);
        } else if (locked.os && !locked.os.includes('linux')) {
          missing.push(`${key} -> ${name} (locked entry is not linux)`);
        } else if (locked.libc && !locked.libc.includes('glibc')) {
          missing.push(`${key} -> ${name} (locked entry is ${locked.libc.join('/')})`);
        }
      }
    }
  }
  return missing;
}

describe('scaffold lockfiles carry sandbox platform binaries', () => {
  const lockfiles = scaffoldLockfiles();

  it('finds scaffold lockfiles to check', () => {
    expect(lockfiles.map((l) => l.id)).toContain('scaffold-react');
  });

  for (const { id, lock } of lockfiles) {
    it(`${id}: every native package has its linux glibc binary locked`, () => {
      const { packages } = JSON.parse(readFileSync(lock, 'utf8')) as {
        packages: Record<string, LockEntry>;
      };
      expect(missingSandboxBinaries(packages)).toEqual([]);
    });
  }

  it('flags a darwin-only lock the way a pruned Mac install would leave it', () => {
    const packages: Record<string, LockEntry> = {
      '': {},
      'node_modules/rollup': {
        optionalDependencies: {
          '@rollup/rollup-darwin-arm64': '4.0.0',
          '@rollup/rollup-linux-x64-gnu': '4.0.0',
          '@rollup/rollup-linux-x64-musl': '4.0.0',
        },
      },
      'node_modules/@rollup/rollup-darwin-arm64': { os: ['darwin'], cpu: ['arm64'] },
      'node_modules/esbuild': {
        optionalDependencies: { '@esbuild/linux-x64': '0.25.0', '@esbuild/darwin-arm64': '0.25.0' },
      },
      'node_modules/@esbuild/darwin-arm64': { os: ['darwin'], cpu: ['arm64'] },
    };
    expect(missingSandboxBinaries(packages)).toEqual([
      'node_modules/rollup -> @rollup/rollup-linux-x64-gnu (not in lockfile)',
      'node_modules/esbuild -> @esbuild/linux-x64 (not in lockfile)',
    ]);
  });

  it('resolves nested copies before hoisted ones', () => {
    const packages: Record<string, LockEntry> = {
      'node_modules/a/node_modules/esbuild': {},
      'node_modules/a/node_modules/@esbuild/linux-x64': { os: ['linux'] },
      'node_modules/@esbuild/linux-x64': { os: ['linux'] },
    };
    expect(resolveLocked(packages, 'node_modules/a/node_modules/esbuild', '@esbuild/linux-x64'))
      .toBe('node_modules/a/node_modules/@esbuild/linux-x64');
    expect(resolveLocked(packages, 'node_modules/b', '@esbuild/linux-x64'))
      .toBe('node_modules/@esbuild/linux-x64');
  });
});
