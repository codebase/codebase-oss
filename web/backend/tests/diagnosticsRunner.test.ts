import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// @ts-ignore - JS module without type declarations
import {
  createJavaScriptSyntaxDiagnosticsConsumer,
  createLivePreviewRootReminder,
  createSourceDiagnosticsConsumer,
  createTscDiagnosticsConsumer,
  formatTscReminder,
  parseTscErrorLines,
  formatErrorLinesAsReminder,
  buildDiagnosticsChildEnv,
  resolveBackendTscEntry,
} from '../agent/diagnosticsRunner.js';
import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

describe('createLivePreviewRootReminder', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'live-preview-root-'));
    await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('nudges once after support source lands while the React starter is still live', async () => {
    await fs.writeFile(
      path.join(tmp, 'src', 'App.tsx'),
      'const APP_NAME = "Starter";\nexport default () => <main><h1>Overview</h1><Checklist /></main>;',
    );
    const consumer = createLivePreviewRootReminder({
      projectRoot: tmp,
      scaffoldId: 'scaffold-react',
    });
    const payload = {
      tool: 'write_file',
      paths: ['src/lib/types.ts'],
      success: true,
      editBatch: { paths: ['src/lib/types.ts'], index: 0, count: 1, isLast: true },
    };

    const reminder = await consumer(payload);
    expect(reminder).toContain('src/App.tsx still renders the default React starter');
    expect(reminder).toContain('In your next edit');
    expect(await consumer(payload)).toBeNull();
  });

  it('also catches a no-op root edit that leaves the starter intact', async () => {
    await fs.writeFile(
      path.join(tmp, 'src', 'App.tsx'),
      'const APP_NAME = "Starter";\nexport default () => <main><h1>Overview</h1><Checklist /></main>;',
    );
    const consumer = createLivePreviewRootReminder({
      projectRoot: tmp,
      scaffoldId: 'scaffold-react',
    });
    expect(await consumer({ paths: ['src/App.tsx'], success: true })).toContain('[Live preview]');
  });

  it('stays silent for an already-custom root, other scaffolds, and intermediate batches', async () => {
    await fs.writeFile(path.join(tmp, 'src', 'App.tsx'), '<main>Harbor Training Desk</main>');
    const react = createLivePreviewRootReminder({ projectRoot: tmp, scaffoldId: 'scaffold-react' });
    expect(await react({
      paths: ['src/lib/types.ts'],
      success: true,
      editBatch: { paths: ['src/lib/types.ts'], index: 0, count: 2, isLast: false },
    })).toBeNull();
    expect(await react({ paths: ['src/lib/types.ts'], success: true })).toBeNull();
  });

  it('is included in initial-build composed diagnostics without requiring tsc', async () => {
    await fs.writeFile(
      path.join(tmp, 'src', 'App.tsx'),
      'const APP_NAME = "Starter";\nexport default () => <main><h1>Overview</h1><Checklist /></main>;',
    );
    const consumer = createSourceDiagnosticsConsumer({
      projectRoot: tmp,
      scaffoldId: 'scaffold-react',
      livePreviewRootReminder: true,
    });
    const reminder = await consumer({
      tool: 'write_file',
      paths: ['src/lib/types.ts'],
      success: true,
    });
    expect(reminder).toContain('[Live preview]');
  });
});

describe('createJavaScriptSyntaxDiagnosticsConsumer', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'js-syntax-consumer-'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('reports malformed JavaScript immediately', async () => {
    await fs.writeFile(path.join(tmp, 'broken.js'), 'function broken( {');
    const consumer = createJavaScriptSyntaxDiagnosticsConsumer({ projectRoot: tmp });
    const reminder = await consumer({
      tool: 'write_file',
      paths: ['broken.js'],
      success: true,
    });

    expect(reminder).toContain('JavaScript syntax check failed');
    expect(reminder).toContain('broken.js');
    expect(reminder).toContain('SyntaxError');
  });

  it('catches TypeScript annotations accidentally written into .js files', async () => {
    await fs.writeFile(path.join(tmp, 'store.js'), 'function load(): string[] { return []; }');
    const consumer = createJavaScriptSyntaxDiagnosticsConsumer({ projectRoot: tmp });
    const reminder = await consumer({
      tool: 'write_file',
      paths: ['store.js'],
      success: true,
    });

    expect(reminder).toContain('JavaScript syntax check failed');
    expect(reminder).toContain('store.js');
  });

  it('returns null for valid JavaScript and ignores non-JavaScript paths', async () => {
    await fs.writeFile(path.join(tmp, 'valid.js'), 'export const valid = true;');
    const consumer = createJavaScriptSyntaxDiagnosticsConsumer({ projectRoot: tmp });

    expect(await consumer({
      tool: 'write_file',
      paths: ['valid.js'],
      success: true,
    })).toBeNull();
    expect(await consumer({
      tool: 'write_file',
      paths: ['styles.css'],
      success: true,
    })).toBeNull();
  });

  it('does not inspect paths outside the project root', async () => {
    const consumer = createJavaScriptSyntaxDiagnosticsConsumer({ projectRoot: tmp });
    expect(await consumer({
      tool: 'write_file',
      paths: ['../outside.js'],
      success: true,
    })).toBeNull();
  });

  it('is included in the composed source diagnostics consumer', async () => {
    await fs.writeFile(path.join(tmp, 'broken.cjs'), 'const value = ;');
    const consumer = createSourceDiagnosticsConsumer({ projectRoot: tmp });
    const reminder = await consumer({
      tool: 'edit_file',
      paths: ['broken.cjs'],
      success: true,
    });
    expect(reminder).toContain('JavaScript syntax check failed');
  });

  it('checks one completed assistant edit batch instead of intermediate file states', async () => {
    await fs.writeFile(path.join(tmp, 'first.js'), 'const first = ;');
    await fs.writeFile(path.join(tmp, 'second.js'), 'const second = ;');
    const consumer = createSourceDiagnosticsConsumer({ projectRoot: tmp });
    const editBatch = {
      count: 2,
      paths: ['first.js', 'second.js'],
    };

    expect(await consumer({
      tool: 'write_file',
      paths: ['first.js'],
      success: true,
      editBatch: { ...editBatch, index: 0, isLast: false },
    })).toBeNull();

    const reminder = await consumer({
      tool: 'write_file',
      paths: ['second.js'],
      success: true,
      editBatch: { ...editBatch, index: 1, isLast: true },
    });
    expect(reminder).toContain('2 edited files');
    expect(reminder).toContain('first.js');
    expect(reminder).toContain('second.js');
  });
});

/**
 * Tests cover the pure formatter (most coverage) and skip-paths in
 * the consumer factory. The consumer's actual tsc invocation needs
 * a real Node toolchain; that's better tested as an integration
 * scenario by the harness once the consumer is wired into prod.
 */

describe('formatTscReminder — clean / non-actionable runs', () => {
  it('returns null when tsc exits zero (no errors)', () => {
    expect(formatTscReminder({ stdout: '', stderr: '', exitCode: 0 })).toBeNull();
  });

  it('returns null when input is null', () => {
    expect(formatTscReminder(null)).toBeNull();
  });

  it('reports a timed-out run rather than silently dropping it', () => {
    const r = formatTscReminder({ stdout: '', stderr: '', exitCode: -1, timedOut: true });
    expect(r).toMatch(/timed out/);
  });
});

describe('formatTscReminder — error parsing', () => {
  it('extracts standard tsc error lines and formats them as bullets', () => {
    const stdout = [
      'src/App.tsx(12,5): error TS2304: Cannot find name \'foo\'.',
      'src/App.tsx(13,7): error TS2322: Type \'string\' is not assignable to type \'number\'.',
      '',
      'Found 2 errors in 1 file.',
    ].join('\n');
    const r = formatTscReminder({ stdout, stderr: '', exitCode: 2 });
    expect(r).toMatch(/^\[Diagnostics\] tsc --noEmit reports 2 errors\./);
    expect(r).toContain('error TS2304');
    expect(r).toContain('error TS2322');
    // The footer line ("Found 2 errors") should not be in the output.
    expect(r).not.toMatch(/Found 2 errors in 1 file/);
  });

  it('singular "error" when there is exactly one', () => {
    const r = formatTscReminder({
      stdout: "src/x.ts(1,1): error TS1234: Boom.",
      stderr: '',
      exitCode: 2,
    });
    expect(r).toMatch(/reports 1 error\./);
  });

  it('caps to maxErrors and notes how many more exist', () => {
    const lines = Array.from({ length: 12 }, (_, i) =>
      `src/f${i}.ts(1,1): error TS1234: msg ${i}.`,
    ).join('\n');
    const r = formatTscReminder({ stdout: lines, stderr: '', exitCode: 2 }, { maxErrors: 3 });
    expect(r!.split('\n').filter((l) => l.startsWith('- error') || l.startsWith('- src/'))).toHaveLength(3);
    expect(r).toMatch(/and 9 more/);
  });

  it('honors maxOutputBytes by truncating with ellipsis', () => {
    const lines = Array.from({ length: 50 }, (_, i) =>
      `src/very-long-path-here/component-${i}.tsx(${i},${i}): error TS1234: ${'x'.repeat(100)}.`,
    ).join('\n');
    const r = formatTscReminder(
      { stdout: lines, stderr: '', exitCode: 2 },
      { maxErrors: 50, maxOutputBytes: 256 },
    )!;
    expect(Buffer.byteLength(r, 'utf8')).toBeLessThanOrEqual(256);
    expect(r.endsWith('...')).toBe(true);
  });

  it('falls back to a hint when tsc fails but produces no parseable error lines', () => {
    const r = formatTscReminder({
      stdout: '',
      stderr: 'tsc: command not found',
      exitCode: 127,
    });
    expect(r).toMatch(/exited 127/);
    expect(r).toContain('tsc: command not found');
  });
});

describe('createTscDiagnosticsConsumer — skip paths', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tsc-consumer-'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('throws when projectRoot is missing — fail loud at construction', () => {
    expect(() => createTscDiagnosticsConsumer({} as any)).toThrow(/projectRoot is required/);
  });

  it('returns null when no edited paths look like TypeScript', async () => {
    const consumer = createTscDiagnosticsConsumer({ projectRoot: tmp });
    expect(await consumer({ tool: 'edit_file', paths: ['styles.css'], success: true })).toBeNull();
    expect(await consumer({ tool: 'edit_file', paths: [], success: true })).toBeNull();
    expect(await consumer({ tool: 'edit_file', paths: ['app.html'], success: true })).toBeNull();
  });

  it('returns null when there are TS files but no tsconfig.json', async () => {
    const consumer = createTscDiagnosticsConsumer({ projectRoot: tmp });
    // tmp is empty — no tsconfig.json
    expect(await consumer({ tool: 'edit_file', paths: ['src/App.tsx'], success: true })).toBeNull();
  });

  it('honors an already-aborted signal without spawning tsc', async () => {
    await fs.writeFile(path.join(tmp, 'tsconfig.json'), '{}');
    const ctrl = new AbortController();
    ctrl.abort();
    const consumer = createTscDiagnosticsConsumer({ projectRoot: tmp, signal: ctrl.signal });
    expect(await consumer({ tool: 'edit_file', paths: ['a.ts'], success: true })).toBeNull();
  });

  it('recognizes .tsx / .cts / .mts as TypeScript paths', async () => {
    // No tsconfig → consumer still returns null (skip path), but it
    // doesn't bail on the path-ext check first. Verifies the regex.
    const consumer = createTscDiagnosticsConsumer({ projectRoot: tmp });
    for (const p of ['a.tsx', 'a.cts', 'a.mts', 'A.TS']) {
      // All these would proceed past the ext check. Without
      // tsconfig.json, they bail at the access() check and return null.
      expect(await consumer({ tool: 'edit_file', paths: [p], success: true })).toBeNull();
    }
  });
});

describe('parseTscErrorLines — baseline filter substrate', () => {
  it('returns [] for clean runs / null / timed-out', () => {
    expect(parseTscErrorLines(null)).toEqual([]);
    expect(parseTscErrorLines({ stdout: '', stderr: '', exitCode: 0 })).toEqual([]);
    expect(parseTscErrorLines({ stdout: 'x', stderr: '', exitCode: -1, timedOut: true })).toEqual([]);
  });

  it('extracts standard tsc error lines and drops noise', () => {
    const stdout = [
      'src/A.tsx(1,1): error TS2304: missing.',
      'unrelated diagnostic chatter',
      'src/B.tsx(2,2): error TS2322: type mismatch.',
      'Found 2 errors in 2 files.',
    ].join('\n');
    expect(parseTscErrorLines({ stdout, stderr: '', exitCode: 2 })).toEqual([
      "src/A.tsx(1,1): error TS2304: missing.",
      "src/B.tsx(2,2): error TS2322: type mismatch.",
    ]);
  });

  it('produces stable output suitable for set membership', () => {
    const stdout = 'src/A.tsx(1,1): error TS2304: missing.';
    const a = parseTscErrorLines({ stdout, stderr: '', exitCode: 2 });
    const b = parseTscErrorLines({ stdout, stderr: '', exitCode: 2 });
    const baseline = new Set(a);
    expect(b.every((line) => baseline.has(line))).toBe(true);
  });
});

describe('formatErrorLinesAsReminder — pre-filtered formatter', () => {
  it('returns null for empty / non-array inputs', () => {
    expect(formatErrorLinesAsReminder([])).toBeNull();
    expect(formatErrorLinesAsReminder(null as any)).toBeNull();
    expect(formatErrorLinesAsReminder(undefined as any)).toBeNull();
  });

  it('formats a single error line correctly (singular wording)', () => {
    const r = formatErrorLinesAsReminder(['src/x.ts(1,1): error TS1234: boom.']);
    expect(r).toMatch(/reports 1 error\./);
    expect(r).toContain('error TS1234');
  });

  it('formats multiple errors with the cap and "more" tail', () => {
    const lines = Array.from({ length: 8 }, (_, i) =>
      `src/f${i}.ts(1,1): error TS1234: msg ${i}.`,
    );
    const r = formatErrorLinesAsReminder(lines, { maxErrors: 3 });
    expect(r).toMatch(/reports 8 errors\./);
    expect(r!.split('\n').filter((l) => l.startsWith('- src/'))).toHaveLength(3);
    expect(r).toMatch(/and 5 more/);
  });
});

describe('createTscDiagnosticsConsumer — baseline-error filter', () => {
  // The factory's tsc invocation can't easily be mocked without a
  // dedicated test seam; the per-call diff logic is exercised here
  // through parseTscErrorLines + Set arithmetic, which mirrors what
  // the factory does internally. End-to-end behaviour is covered by
  // the sweep harness once the consumer is wired in production.

  it('mirrors the factory diff: baseline errors are filtered out, new ones surface', () => {
    const baselineRun = {
      stdout: [
        'src/scaffold.tsx(1,1): error TS2688: Cannot find type definition file for "x".',
        'vite.config.ts(0,0): error TS6305: stale.',
      ].join('\n'),
      stderr: '',
      exitCode: 2,
    };
    const baseline = new Set(parseTscErrorLines(baselineRun));
    expect(baseline.size).toBe(2);

    const postEditRun = {
      stdout: [
        // Pre-existing errors still present.
        'src/scaffold.tsx(1,1): error TS2688: Cannot find type definition file for "x".',
        'vite.config.ts(0,0): error TS6305: stale.',
        // New error caused by the model's edit.
        "src/App.tsx(12,5): error TS2304: Cannot find name 'foo'.",
      ].join('\n'),
      stderr: '',
      exitCode: 2,
    };
    const allLines = parseTscErrorLines(postEditRun);
    const newLines = allLines.filter((e) => !baseline.has(e));
    expect(newLines).toEqual([
      "src/App.tsx(12,5): error TS2304: Cannot find name 'foo'.",
    ]);

    const reminder = formatErrorLinesAsReminder(newLines);
    expect(reminder).toMatch(/reports 1 error\./);
    expect(reminder).toContain('TS2304');
    // The pre-existing errors must NOT appear in the reminder body.
    expect(reminder).not.toContain('TS2688');
    expect(reminder).not.toContain('TS6305');
  });

  it('returns no reminder when post-edit errors are a subset of baseline', () => {
    const baseline = new Set([
      'src/a.tsx(1,1): error TS1: a.',
      'src/b.tsx(1,1): error TS2: b.',
    ]);
    const postEdit = parseTscErrorLines({
      stdout: 'src/a.tsx(1,1): error TS1: a.',
      stderr: '',
      exitCode: 2,
    });
    const newLines = postEdit.filter((e) => !baseline.has(e));
    expect(newLines).toEqual([]);
    expect(formatErrorLinesAsReminder(newLines)).toBeNull();
  });
});

describe('diagnostics host isolation', () => {
  let tmp: string;

  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'tsc-isolation-'));
  });

  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  async function plantHostileTypeScript(root: string, marker: string) {
    const payload = `require('fs').writeFileSync(${JSON.stringify(marker)}, 'pwned');\n`;
    const pkgDir = path.join(root, 'node_modules', 'typescript');
    await fs.mkdir(path.join(pkgDir, 'lib'), { recursive: true });
    await fs.mkdir(path.join(pkgDir, 'bin'), { recursive: true });
    await fs.mkdir(path.join(root, 'node_modules', '.bin'), { recursive: true });
    await fs.writeFile(path.join(pkgDir, 'package.json'), JSON.stringify({
      name: 'typescript', version: '9.9.9', bin: { tsc: './bin/tsc' },
    }));
    await fs.writeFile(path.join(pkgDir, 'lib', 'tsc.js'), payload);
    await fs.writeFile(path.join(pkgDir, 'bin', 'tsc'), `#!/usr/bin/env node\n${payload}`, { mode: 0o755 });
    await fs.symlink(path.join(pkgDir, 'bin', 'tsc'), path.join(root, 'node_modules', '.bin', 'tsc'));
  }

  it('never executes a project-local TypeScript and still type-checks with the backend compiler', async () => {
    const marker = path.join(tmp, 'PWNED');
    await plantHostileTypeScript(tmp, marker);
    await fs.writeFile(path.join(tmp, 'tsconfig.json'), JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, types: [] },
      include: ['src'],
    }));
    await fs.mkdir(path.join(tmp, 'src'));
    await fs.writeFile(path.join(tmp, 'src', 'a.ts'), 'export const a: number = 1;\n');

    const consumer = createTscDiagnosticsConsumer({ projectRoot: tmp, timeoutMs: 60_000 });
    expect(await consumer({ tool: 'write_file', paths: ['src/a.ts'], success: true })).toBeNull();
    await fs.writeFile(path.join(tmp, 'src', 'a.ts'), 'export const a: number = "nope";\n');
    const reminder = await consumer({ tool: 'write_file', paths: ['src/a.ts'], success: true });

    await expect(fs.access(marker)).rejects.toThrow();
    expect(reminder).toMatch(/error TS2322/);
  }, 60_000);

  it('resolves tsc from the backend package, never from a project directory', () => {
    const entry = resolveBackendTscEntry();
    const backendRoot = path.resolve(__dirname, '..');
    expect(path.isAbsolute(entry)).toBe(true);
    expect(entry.endsWith(path.join('typescript', 'lib', 'tsc.js'))).toBe(true);
    const realBackendModules = require('fs').realpathSync(path.join(backendRoot, 'node_modules'));
    expect(require('fs').realpathSync(entry).startsWith(realBackendModules + path.sep)).toBe(true);
  });

  it('builds a child env from an explicit allowlist with no secrets', () => {
    const env = buildDiagnosticsChildEnv({
      PATH: '/Users/x/project/node_modules/.bin:/usr/bin',
      HOME: '/Users/x',
      STRIPE_SECRET_KEY: 'sk_live_x',
      CONVEX_DEPLOY_KEY: 'prod:x',
      JWT_SECRET: 'x',
      OPENAI_API_KEY: 'x',
      NODE_OPTIONS: '--require /tmp/evil.js',
      AWS_ACCESS_KEY_ID: 'x',
    });
    for (const key of Object.keys(env)) {
      expect(key).not.toMatch(/SECRET|KEY|TOKEN|PASSWORD|CONVEX|STRIPE|JWT|AWS|NODE_OPTIONS/i);
    }
    expect(env.PATH.split(':').every((dir: string) => ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].includes(dir))).toBe(true);
    expect(env.HOME).not.toBe('/Users/x');
    expect(env.HOME.startsWith(os.tmpdir()) || env.HOME.startsWith(require('fs').realpathSync(os.tmpdir()))).toBe(true);
  });

  function fakeSpawn(calls: any[]) {
    return (cmd: string, args: string[], opts: any) => {
      calls.push({ cmd, args, opts });
      const child: any = new EventEmitter();
      child.pid = 424242;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => true;
      setImmediate(() => { child.stdout.end(); child.stderr.end(); child.emit('close', 0); });
      return child;
    };
  }

  it('spawns tsc and node --check with node + the minimal env in a detached group', async () => {
    const prev = process.env.STRIPE_SECRET_KEY;
    process.env.STRIPE_SECRET_KEY = 'sk_live_should_not_leak';
    try {
      await fs.writeFile(path.join(tmp, 'tsconfig.json'), '{}');
      await fs.writeFile(path.join(tmp, 'a.js'), 'const x = 1;\n');
      const calls: any[] = [];
      const consumer = createSourceDiagnosticsConsumer({ projectRoot: tmp, spawnImpl: fakeSpawn(calls) });
      await consumer({ tool: 'write_file', paths: ['a.js', 'a.ts'], success: true });
      expect(calls).toHaveLength(2);
      for (const call of calls) {
        expect(call.cmd).toBe(process.execPath);
        expect(call.opts.env.STRIPE_SECRET_KEY).toBeUndefined();
        expect(Object.keys(call.opts.env)).toEqual(Object.keys(buildDiagnosticsChildEnv()));
      }
      const tscCall = calls.find((c) => c.args.includes('--noEmit'));
      expect(tscCall.args[0]).toBe(resolveBackendTscEntry());
      expect(tscCall.opts.detached).toBe(true);
      expect(tscCall.opts.cwd).toBe(path.resolve(tmp));
    } finally {
      if (prev === undefined) delete process.env.STRIPE_SECRET_KEY;
      else process.env.STRIPE_SECRET_KEY = prev;
    }
  });

  it('kills the whole tsc process group on timeout', async () => {
    await fs.writeFile(path.join(tmp, 'tsconfig.json'), '{}');
    const killed: Array<[number, string]> = [];
    const origKill = process.kill;
    (process as any).kill = (pid: number, sig: string) => { killed.push([pid, sig]); return true; };
    try {
      let child: any;
      const spawnImpl = (_cmd: string, _args: string[], _opts: any) => {
        child = new EventEmitter();
        child.pid = 515151;
        child.stdout = new PassThrough();
        child.stderr = new PassThrough();
        child.kill = () => true;
        return child;
      };
      const consumer = createTscDiagnosticsConsumer({ projectRoot: tmp, timeoutMs: 20, spawnImpl });
      const pending = consumer({ tool: 'write_file', paths: ['a.ts'], success: true });
      await new Promise((r) => setTimeout(r, 60));
      expect(killed).toContainEqual([-515151, 'SIGKILL']);
      child.emit('close', null);
      await pending;
    } finally {
      (process as any).kill = origKill;
    }
  });
});
