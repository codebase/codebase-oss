import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { promises as fsp } from 'fs';
import path from 'path';
import os from 'os';
import {
  loadProtectedPaths,
  inspectShellCommand,
  tokenizeShell,
  splitSegments,
  // @ts-expect-error JS module imported into TS test
} from '../agent/protectedPathGuard.js';

let tmpRoot: string;

beforeAll(async () => {
  tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), 'guard-test-'));
});

afterAll(async () => {
  await fsp.rm(tmpRoot, { recursive: true, force: true });
});

async function makeProject(scaffoldId: string, files: Record<string, string> = {}) {
  const dir = await fsp.mkdtemp(path.join(tmpRoot, `${scaffoldId}-`));
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, content, 'utf-8');
  }
  return dir;
}

describe('tokenizeShell', () => {
  it('splits whitespace-separated tokens', () => {
    expect(tokenizeShell('rm a b c')).toEqual(['rm', 'a', 'b', 'c']);
  });

  it('honors single quotes', () => {
    expect(tokenizeShell("rm 'a b' c")).toEqual(['rm', 'a b', 'c']);
  });

  it('honors double quotes with escapes', () => {
    expect(tokenizeShell('rm "a \\"b\\""')).toEqual(['rm', 'a "b"']);
  });

  it('handles backslash escapes outside quotes', () => {
    expect(tokenizeShell('rm a\\ b')).toEqual(['rm', 'a b']);
  });
});

describe('splitSegments', () => {
  it('splits on semicolons', () => {
    expect(splitSegments('rm a; rm b')).toEqual(['rm a', 'rm b']);
  });

  it('splits on && and ||', () => {
    expect(splitSegments('rm a && rm b || echo done')).toEqual([
      'rm a',
      'rm b',
      'echo done',
    ]);
  });

  it('splits on pipes', () => {
    expect(splitSegments('cat foo | xargs rm')).toEqual(['cat foo', 'xargs rm']);
  });

  it('does not split inside quotes', () => {
    expect(splitSegments('echo "a; b && c" && rm x')).toEqual([
      'echo "a; b && c"',
      'rm x',
    ]);
  });

  // ─── F-E: separators and nesting that used to hide a command ──────
  it('splits on raw newlines', () => {
    expect(splitSegments('echo x\nrm b')).toEqual(['echo x', 'rm b']);
    expect(splitSegments('echo x\r\nrm b')).toEqual(['echo x', 'rm b']);
  });

  it('splits on the background operator', () => {
    expect(splitSegments('echo hi & rm b')).toEqual(['echo hi', 'rm b']);
  });

  it('does not treat fd redirects as background', () => {
    expect(splitSegments('npm run build 2>&1')).toEqual(['npm run build 2>&1']);
    expect(splitSegments('npm run build &> log')).toEqual(['npm run build &> log']);
  });

  it('expands command substitutions into their own segments', () => {
    expect(splitSegments('echo $(rm b)')).toContain('rm b');
    expect(splitSegments('echo `rm b`')).toContain('rm b');
    expect(splitSegments('echo "$(rm b)"')).toContain('rm b');
  });

  it('does not expand substitutions inside single quotes', () => {
    expect(splitSegments("echo '$(rm b)'")).toEqual(["echo '$(rm b)'"]);
  });

  it('expands nested shell scripts', () => {
    expect(splitSegments("bash -c 'rm b'")).toContain('rm b');
    expect(splitSegments('sh -c "rm b; rm c"')).toEqual(
      expect.arrayContaining(['rm b', 'rm c'])
    );
    expect(splitSegments("/bin/bash -lc 'rm b'")).toContain('rm b');
  });
});

describe('loadProtectedPaths — scaffold variations', () => {
  for (const scaffold of [
    'scaffold-vanilla',
    'scaffold-react',
    'scaffold-next',
  ]) {
    it(`includes universal + framework essentials for ${scaffold}`, async () => {
      const dir = await makeProject(scaffold);
      const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: scaffold });
      expect(set.has('package.json')).toBe(true);
      expect(set.has('RULES.md')).toBe(true);
      expect(set.has('.git')).toBe(true);
    });
  }

  it('scaffold-next includes App Router specials', async () => {
    const dir = await makeProject('scaffold-next');
    const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    expect(set.has('app/layout.tsx')).toBe(true);
    expect(set.has('app/page.tsx')).toBe(true);
    expect(set.has('app/error.tsx')).toBe(true);
    expect(set.has('app/not-found.tsx')).toBe(true);
    expect(set.has('app/global-error.tsx')).toBe(true);
  });

  it('scaffold-react includes Vite entry files', async () => {
    const dir = await makeProject('scaffold-react');
    const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-react' });
    expect(set.has('index.html')).toBe(true);
    expect(set.has('src/main.tsx')).toBe(true);
    expect(set.has('src/App.tsx')).toBe(true);
    expect(set.has('vite.config.ts')).toBe(true);
  });

  it('scaffold-vanilla includes index.html only as framework essential', async () => {
    const dir = await makeProject('scaffold-vanilla');
    const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-vanilla' });
    expect(set.has('index.html')).toBe(true);
  });

  it('reads RULES.md when present and merges with universal', async () => {
    const dir = await makeProject('scaffold-vanilla', {
      'RULES.md': `# Rules\n\n## Scaffold Invariants\n\n- custom/important.js\n- another.config.js\n`,
    });
    const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-vanilla' });
    expect(set.has('custom/important.js')).toBe(true);
    expect(set.has('another.config.js')).toBe(true);
    expect(set.has('package.json')).toBe(true);
  });

  it('reads manifest entryFiles and guardedFiles when present', async () => {
    const dir = await makeProject('scaffold-vanilla', {
      '.codebase/scaffold-manifest.json': JSON.stringify({
        entryFiles: ['index.html', '.codebase/codebase-check.mjs'],
        guardedFiles: ['package.json', 'src/locked.js'],
      }),
    });
    const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-vanilla' });
    expect(set.has('.codebase/codebase-check.mjs')).toBe(true);
    expect(set.has('src/locked.js')).toBe(true);
  });

  it('handles unknown scaffoldId gracefully (universal only)', async () => {
    const dir = await makeProject('unknown');
    const set = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-bogus' });
    expect(set.has('package.json')).toBe(true);
    expect(set.size).toBeGreaterThan(0);
  });
});

describe('inspectShellCommand — F-E segmentation bypasses', () => {
  async function nextProject() {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({
      projectRoot: dir,
      scaffoldId: 'scaffold-next',
    });
    return { projectRoot: dir, protectedPaths };
  }

  it('refuses an rm hidden behind a newline', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: 'echo x\nrm package.json' });
    expect(result.refused).toBe(true);
  });

  it('refuses an rm hidden behind a background operator', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: 'echo x & rm package.json' });
    expect(result.refused).toBe(true);
  });

  it('refuses an rm nested in bash -c', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: "bash -c 'rm package.json'" });
    expect(result.refused).toBe(true);
  });

  it('refuses an rm inside a command substitution', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: 'echo $(rm package.json)' });
    expect(result.refused).toBe(true);
  });

  it('refuses rm whose targets come from a substitution naming a protected file', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: 'rm $(echo package.json)' });
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('substitution');
  });

  it('still allows substitution-built removals that name nothing protected', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: 'rm -rf $(npm root)/.cache' });
    expect(result.refused).toBe(false);
  });

  it('does not fire on a substitution inside single quotes', async () => {
    const ctx = await nextProject();
    const result = await inspectShellCommand({ ...ctx, command: "echo '$(rm package.json)'" });
    expect(result.refused).toBe(false);
  });
});

describe('inspectShellCommand — destructive patterns', () => {
  it('refuses `rm` of a Next.js error page (the original incident)', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm app/global-error.tsx app/500.tsx app/not-found.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
    // Either error.tsx-family file should be flagged first
    expect(result.blockedFiles.length).toBeGreaterThan(0);
  });

  it('refuses `rm -rf` on a protected file', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm -rf app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `rm -rf app/` (parent of protected files)', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm -rf app',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `rmdir` of a parent dir of protected files', async () => {
    const dir = await makeProject('scaffold-react');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-react' });
    const result = await inspectShellCommand({
      command: 'rmdir src',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `unlink` on package.json', async () => {
    const dir = await makeProject('scaffold-vanilla');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-vanilla' });
    const result = await inspectShellCommand({
      command: 'unlink package.json',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `git rm` on a protected file', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'git rm app/layout.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('git-rm');
  });

  it('refuses `git rm --cached` on a protected file', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'git rm --cached app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `mv` of a protected file to /tmp', async () => {
    const dir = await makeProject('scaffold-react');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-react' });
    const result = await inspectShellCommand({
      command: 'mv src/main.tsx /tmp/backup.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('mv');
  });

  it('refuses redirect-to-truncate `> path`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: '> app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('truncate-redirect');
  });

  it('refuses `: > path` truncate idiom', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: ': > app/layout.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `cp /dev/null path` zero-out idiom', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'cp /dev/null app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('cp-devnull');
  });

  it('refuses `truncate -s 0` on protected file', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'truncate -s 0 app/error.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `find <protected-dir> -delete`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'find app -name "*.tsx" -delete',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
    expect(result.reason).toBe('find-delete');
  });

  it('refuses `find <protected-dir> -exec rm`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'find app -exec rm {} ;',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses compound command where any segment is destructive', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'echo "fixing"; rm app/error.tsx && echo done',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses glob removal that touches protected files', async () => {
    const dir = await makeProject('scaffold-next', {
      'app/page.tsx': 'export default function Page() {}',
      'app/layout.tsx': 'export default function L() {}',
      'app/error.tsx': 'export default function E() {}',
    });
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm app/*.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });
});

describe('inspectShellCommand — allowed (non-destructive or non-protected)', () => {
  it('allows `npm run build`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'npm run build 2>&1 | tail -20',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });

  it('allows `rm -rf node_modules`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm -rf node_modules',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });

  it('allows `rm -rf coverage` (unguarded output directory)', async () => {
    // `.next/` itself is guarded by the Next manifest (`.next/**/*`), so the
    // unguarded probe is a directory no scaffold lists.
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm -rf coverage',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });

  it('allows `rm dist/foo.js` (build output)', async () => {
    const dir = await makeProject('scaffold-react');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-react' });
    const result = await inspectShellCommand({
      command: 'rm dist/foo.js',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });

  it('allows `rm` of an arbitrary user component', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm app/components/Header.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });

  it('allows append redirect `>> app/page.tsx`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'echo "// note" >> app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    // Append doesn't truncate — guard allows it.
    expect(result.refused).toBe(false);
  });

  it('allows empty / no-command input', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: '',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });

  it('allows `mv` of non-protected file', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'mv old-feature.tsx new-feature.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(false);
  });
});

describe('inspectShellCommand — universal protections', () => {
  it('refuses `rm package.json` regardless of scaffold', async () => {
    for (const scaffold of ['scaffold-vanilla', 'scaffold-react', 'scaffold-next']) {
      const dir = await makeProject(scaffold);
      const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: scaffold });
      const result = await inspectShellCommand({
        command: 'rm package.json',
        projectRoot: dir,
        protectedPaths,
      });
      expect(result.refused, `should refuse for ${scaffold}`).toBe(true);
    }
  });

  it('refuses `rm tsconfig.json` regardless of scaffold', async () => {
    for (const scaffold of ['scaffold-react', 'scaffold-next']) {
      const dir = await makeProject(scaffold);
      const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: scaffold });
      const result = await inspectShellCommand({
        command: 'rm tsconfig.json',
        projectRoot: dir,
        protectedPaths,
      });
      expect(result.refused).toBe(true);
    }
  });

  it('refuses `rm -rf .git`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm -rf .git',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses `rm RULES.md`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm RULES.md',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });
});

describe('inspectShellCommand — edge cases', () => {
  it('handles env-var prefixed commands `FOO=bar rm app/page.tsx`', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'CI=1 rm app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('handles quoted protected paths', async () => {
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm "app/page.tsx"',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('refuses absolute paths that look like protected paths inside root (defensive)', async () => {
    // We intentionally only check relative paths — absolute paths that
    // happen to match are NOT auto-refused (the safePath check upstream
    // handles those). Sanity: a relative path with leading ./ still works.
    const dir = await makeProject('scaffold-next');
    const protectedPaths = await loadProtectedPaths({ projectRoot: dir, scaffoldId: 'scaffold-next' });
    const result = await inspectShellCommand({
      command: 'rm ./app/page.tsx',
      projectRoot: dir,
      protectedPaths,
    });
    expect(result.refused).toBe(true);
  });

  it('returns refused: false when protectedPaths is empty', async () => {
    const dir = await makeProject('scaffold-next');
    const result = await inspectShellCommand({
      command: 'rm app/page.tsx',
      projectRoot: dir,
      protectedPaths: new Set(),
    });
    expect(result.refused).toBe(false);
  });
});

describe('dot-segment and in-place-writer coverage (audit B4)', () => {
  async function nextProject() {
    const projectRoot = await makeProject('scaffold-react', { 'package.json': '{}' });
    const protectedPaths = await loadProtectedPaths({ projectRoot, scaffoldId: 'scaffold-react' });
    return { projectRoot, protectedPaths };
  }

  it('refuses removals that reach a protected file through .. or absolute paths', async () => {
    const ctx = await nextProject();
    for (const command of [
      'rm src/../package.json',
      'rm ./app/../package.json',
      `rm ${ctx.projectRoot}/package.json`,
    ]) {
      const result = await inspectShellCommand({ ...ctx, command });
      expect(result.refused, command).toBe(true);
    }
  });

  it('refuses tee/sed -i/dd overwrites of protected files but allows app files', async () => {
    const ctx = await nextProject();
    for (const command of [
      "echo '' | tee package.json",
      "sed -i 's/x/y/' package.json",
      'dd if=/dev/zero of=package.json',
    ]) {
      const result = await inspectShellCommand({ ...ctx, command });
      expect(result.refused, command).toBe(true);
      expect(result.reason, command).toBe('overwrite');
    }
    for (const command of [
      'echo hi | tee src/notes.txt',
      'echo hi | tee -a package.json',
      "sed -i 's/x/y/' src/app.js",
    ]) {
      const result = await inspectShellCommand({ ...ctx, command });
      expect(result.refused, command).toBe(false);
    }
  });
});

describe('workdir, container paths and variables', () => {
  async function reactProject() {
    const projectRoot = await makeProject('scaffold-react', {
      'package.json': '{}',
      'src/main.tsx': 'x',
      'src/components/Card.tsx': 'x',
    });
    const protectedPaths = await loadProtectedPaths({ projectRoot, scaffoldId: 'scaffold-react' });
    return { projectRoot, protectedPaths };
  }

  it('resolves targets against the command workdir', async () => {
    const ctx = await reactProject();
    const cwd = path.join(ctx.projectRoot, 'src');
    const refused = await inspectShellCommand({ ...ctx, cwd, command: 'rm main.tsx' });
    expect(refused).toMatchObject({ refused: true, blockedFiles: ['src/main.tsx'] });
    const parent = await inspectShellCommand({ ...ctx, cwd, command: 'rm ../package.json' });
    expect(parent.refused).toBe(true);
    const allowed = await inspectShellCommand({ ...ctx, cwd, command: 'rm components/Card.tsx' });
    expect(allowed.refused).toBe(false);
  });

  it('maps /build container paths onto the project root', async () => {
    const ctx = await reactProject();
    for (const command of ['rm /build/package.json', 'rm -rf /build/src', 'rm -rf /build']) {
      const result = await inspectShellCommand({ ...ctx, command });
      expect(result.refused, command).toBe(true);
    }
    const allowed = await inspectShellCommand({ ...ctx, command: 'rm -rf /build/coverage' });
    expect(allowed.refused).toBe(false);
  });

  it('treats . and $PWD as the working directory', async () => {
    const ctx = await reactProject();
    for (const command of ['rm -rf .', 'rm -rf "$PWD"', 'rm "$PWD/package.json"', 'rm ${PWD}/package.json', 'find . -delete', 'find -delete']) {
      const result = await inspectShellCommand({ ...ctx, command });
      expect(result.refused, command).toBe(true);
    }
    const scoped = await inspectShellCommand({ ...ctx, command: 'find ./coverage -name "*.map" -delete' });
    expect(scoped.refused).toBe(false);
  });

  it('refuses destructive commands whose targets hold unexpanded variables', async () => {
    const ctx = await reactProject();
    for (const command of ['rm -rf $TARGET', 'rm "${DIR}/x"', 'mv $SRC /tmp/x', 'truncate -s 0 $F']) {
      const result = await inspectShellCommand({ ...ctx, command });
      expect(result.refused, command).toBe(true);
      expect(result.reason, command).toBe('unexpanded-variable');
    }
    const harmless = await inspectShellCommand({ ...ctx, command: 'echo $HOME && ls $PWD' });
    expect(harmless.refused).toBe(false);
  });
});

