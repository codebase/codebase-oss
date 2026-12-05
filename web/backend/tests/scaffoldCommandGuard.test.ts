import { describe, expect, it } from 'vitest';
import { decideCommandPolicy, createCommandGuardHook } from '../agent/scaffoldCommandGuard.js';
import { markBuildStarted } from '../agent/buildRuntimeState.js';
// @ts-expect-error JS module without types
import { createBuildRun } from '../agent/buildRun.js';

describe('decideCommandPolicy', () => {
  it('allows non-shell tool calls regardless of scaffold', () => {
    const session = { scaffoldId: 'scaffold-next' };
    expect(decideCommandPolicy(session, { name: 'write_file', args: { path: 'app/page.tsx' } })).toBeNull();
    expect(decideCommandPolicy(session, { name: 'read_file', args: { path: 'app/page.tsx' } })).toBeNull();
  });

  it('allows everything when no scaffoldId or projectType is set', () => {
    expect(decideCommandPolicy({}, { name: 'shell', args: { command: 'npm run build' } })).toBeNull();
  });

  it('refuses `next build` for nextjs scaffolds', () => {
    const session = { scaffoldId: 'scaffold-next' };
    const decision = decideCommandPolicy(session, { name: 'shell', args: { command: 'next build' } });
    expect(decision).toMatchObject({ allow: false, reason: 'build-collision:next-build' });
    expect(decision?.message).toContain('codebase:check');
  });

  it('refuses `npx next build`', () => {
    const session = { scaffoldId: 'scaffold-next' };
    const decision = decideCommandPolicy(session, { name: 'shell', args: { command: 'npx next build' } });
    expect(decision?.allow).toBe(false);
  });

  it('refuses `npm run build` for proxy-mode scaffolds', () => {
    const session = { scaffoldId: 'scaffold-next' };
    const decision = decideCommandPolicy(session, { name: 'shell', args: { command: 'npm run build' } });
    expect(decision?.reason).toBe('build-collision:npm-run-build');
  });

  it('refuses `npm run build` regardless of flag prefixes for proxy-mode scaffolds', () => {
    const session = { scaffoldId: 'scaffold-next' };
    const decision = decideCommandPolicy(session, { name: 'shell', args: { command: 'npm --prefix=apps/www run build' } });
    expect(decision?.allow).toBe(false);
  });

  it('refuses `rm -rf .next` and apps/www/.next', () => {
    const session = { scaffoldId: 'scaffold-next' };
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'rm -rf .next' } })?.allow).toBe(false);
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'rm -rf apps/www/.next' } })?.allow).toBe(false);
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'rm -rf .next && npm run build' } })?.allow).toBe(false);
  });

  it('refuses pnpm and yarn build variants', () => {
    const session = { scaffoldId: 'scaffold-next' };
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'pnpm build' } })?.allow).toBe(false);
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'pnpm run build' } })?.allow).toBe(false);
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'yarn build' } })?.allow).toBe(false);
  });

  it('refuses bun build variants', () => {
    const session = { scaffoldId: 'scaffold-next' };
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'bun build' } })?.allow).toBe(false);
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'bun run build' } })?.allow).toBe(false);
  });

  it('refusal message stays router-agnostic (no hard-coded app/page.tsx)', () => {
    const session = { scaffoldId: 'scaffold-next' };
    const decision = decideCommandPolicy(session, { name: 'shell', args: { command: 'next build' } });
    expect(decision?.message).toContain('app/');
    expect(decision?.message).toContain('pages/');
    // Earlier text named app/page.tsx and app/layout.tsx specifically; the
    // softened version must not steer pages-router projects to the wrong files.
    expect(decision?.message).not.toContain('`app/page.tsx`');
    expect(decision?.message).not.toContain('`app/layout.tsx`');
  });

  it('allows benign shell commands on dev-server scaffolds', () => {
    const session = { scaffoldId: 'scaffold-next' };
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'npm run codebase:check' } })).toBeNull();
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'npm install' } })).toBeNull();
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'git status' } })).toBeNull();
    expect(decideCommandPolicy(session, { name: 'shell', args: { command: 'ls -la' } })).toBeNull();
  });

  it('defers production builds on Vite scaffolds to platform verification', () => {
    expect(
      decideCommandPolicy({ scaffoldId: 'scaffold-react', projectType: 'built-frontend' }, { name: 'shell', args: { command: 'npm run build' } }),
    )?.toMatchObject({ allow: false, reason: 'build-collision:npm-run-build' });
    expect(
      decideCommandPolicy({ scaffoldId: 'scaffold-react', projectType: 'built-frontend' }, { name: 'shell', args: { command: 'pnpm run build' } }),
    )?.toMatchObject({ allow: false, reason: 'build-collision:pnpm-build' });
  });

  it('defers `npm run build` on legacy built-frontend projects', () => {
    expect(
      decideCommandPolicy({ projectType: 'built-frontend' }, { name: 'shell', args: { command: 'npm run build' } }),
    )?.toMatchObject({ allow: false, reason: 'build-collision:npm-run-build' });
  });

  it('defers production builds on vanilla and game scaffolds', () => {
    expect(
      decideCommandPolicy({ scaffoldId: 'scaffold-vanilla' }, { name: 'shell', args: { command: 'npm run build' } }),
    )?.toMatchObject({ allow: false, reason: 'build-collision:npm-run-build' });
    expect(
      decideCommandPolicy({ scaffoldId: 'scaffold-3d-physics' }, { name: 'shell', args: { command: 'npm run build 2>&1' } }),
    )?.toMatchObject({ allow: false, reason: 'build-collision:npm-run-build' });
  });

  it('falls back to projectType when scaffoldId is missing (nextjs)', () => {
    const session = { projectType: 'nextjs' };
    const decision = decideCommandPolicy(session, { name: 'shell', args: { command: 'next build' } });
    expect(decision?.allow).toBe(false);
  });
});

describe('createCommandGuardHook', () => {
  it('returns a function bound to the session', () => {
    const hook = createCommandGuardHook({ scaffoldId: 'scaffold-next' });
    expect(typeof hook).toBe('function');
    expect(hook({ name: 'shell', args: { command: 'next build' } })?.allow).toBe(false);
    expect(hook({ name: 'shell', args: { command: 'ls' } })).toBeNull();
  });
});

/**
 * Scaffold-agnostic rules added 2026-05-08 in response to the
 * MiniMax-M2.7-via-codebase outlier in the N=10 baseline sweep, where
 * the model spent 35 shell calls trying to reinstall TypeScript instead
 * of fixing a 1-line type error in source.
 *
 * The pre-installed node_modules contract is platform truth. These
 * rules enforce it at the tool-call layer so a model that ignores the
 * system-prompt directive still can't burn a build's budget on
 * package-install spirals.
 */
describe('scaffold-agnostic rules — package install / cache clean / --force', () => {
  it('allows `npm install <pkg>` under the per-session soft cap', () => {
    for (const scaffoldId of [
      'scaffold-vanilla',
      'scaffold-react',
      'scaffold-next',
    ]) {
      const decision = decideCommandPolicy(
        { scaffoldId },
        { name: 'shell', args: { command: 'npm install typescript' } },
      );
      expect(decision).toBeNull();
    }
  });

  it('refuses explicit npm package installs after the soft cap is exceeded', () => {
    const session = { scaffoldId: 'scaffold-react' };
    for (let i = 0; i < 5; i++) {
      expect(decideCommandPolicy(
        session,
        { name: 'shell', args: { command: `npm install package-${i}` } },
      )).toBeNull();
    }
    const decision = decideCommandPolicy(
      session,
      { name: 'shell', args: { command: 'npm install package-over-cap' } },
    );
    expect(decision?.allow).toBe(false);
    expect(decision?.reason).toMatch(/package-install/);
    expect(decision?.message).toContain('node_modules is the contract');
  });

  it('allows pinned versions, flag-before, and flag-after installs under the soft cap', () => {
    const cases = [
      'npm install typescript@5.3.3',
      'npm install --save-dev typescript',
      'npm install typescript --save-dev',
      'npm install -D @types/node',
    ];
    for (const command of cases) {
      const decision = decideCommandPolicy(
        { scaffoldId: 'scaffold-react' },
        { name: 'shell', args: { command } },
      );
      expect(decision, `should allow under soft cap: ${command}`).toBeNull();
    }
  });

  it('allows bare `npm install` (resync from package.json) on every scaffold', () => {
    for (const scaffoldId of ['scaffold-vanilla', 'scaffold-react', 'scaffold-next']) {
      const decision = decideCommandPolicy(
        { scaffoldId },
        { name: 'shell', args: { command: 'npm install' } },
      );
      expect(decision, `bare npm install should be allowed on ${scaffoldId}`).toBeNull();
    }
  });

  it('allows flag-only npm install variants', () => {
    const cases = [
      'npm install --omit=dev',
      'npm install --no-audit --no-fund',
    ];
    for (const command of cases) {
      const decision = decideCommandPolicy(
        { scaffoldId: 'scaffold-react' },
        { name: 'shell', args: { command } },
      );
      expect(decision, `flag-only should be allowed: ${command}`).toBeNull();
    }
  });

  it('refuses pnpm/yarn/bun explicit-package installs', () => {
    const cases = [
      'pnpm add typescript',
      'pnpm install typescript',
      'pnpm i react@18',
      'yarn add typescript',
      'yarn install typescript',
      'bun add zod',
      'bun install lodash',
    ];
    for (const command of cases) {
      const decision = decideCommandPolicy(
        { scaffoldId: 'scaffold-vanilla' },
        { name: 'shell', args: { command } },
      );
      expect(decision?.allow, `should refuse: ${command}`).toBe(false);
    }
  });

  it('refuses `npm install --force` even without an explicit package', () => {
    const decision = decideCommandPolicy(
      { scaffoldId: 'scaffold-react' },
      { name: 'shell', args: { command: 'npm install --force' } },
    );
    expect(decision?.allow).toBe(false);
    expect(decision?.message).toMatch(/--force/);
  });

  it('refuses `npm cache clean`', () => {
    const decision = decideCommandPolicy(
      { scaffoldId: 'scaffold-vanilla' },
      { name: 'shell', args: { command: 'npm cache clean --force' } },
    );
    expect(decision?.allow).toBe(false);
    expect(decision?.reason).toMatch(/npm-cache-clean/);
  });

  it('catches the actual run-3 outlier commands from the N=10 sweep', () => {
    // Verbatim from /tmp/sweep-n10-baseline-2026-05-08-2026-05-08T19-16-42/
    // MiniMax-M2.7/scaffold-react-run3.jsonl — every one of these would
    // now be refused at the tool layer.
    const verbatim = [
      'npm install typescript@5.3.3 --save-dev --force 2>&1',
      'npm cache clean --force 2>&1 && npm install typescript@5.3.3 --save-dev 2>&1',
    ];
    for (const command of verbatim) {
      const decision = decideCommandPolicy(
        { scaffoldId: 'scaffold-react' },
        { name: 'shell', args: { command } },
      );
      expect(decision?.allow, `outlier command should be refused: ${command}`).toBe(false);
    }
  });

  it('rules apply even when no scaffoldId / projectType is set', () => {
    const session = {};
    for (let i = 0; i < 5; i++) {
      expect(decideCommandPolicy(
        session,
        { name: 'shell', args: { command: `npm install lodash-${i}` } },
      )).toBeNull();
    }
    const decision = decideCommandPolicy(session, {
      name: 'shell',
      args: { command: 'npm install lodash-over-cap' },
    });
    expect(decision?.allow).toBe(false);
  });

  it('gives the next build on the same session a fresh install allowance', () => {
    const session: any = { sessionId: 's1', scaffoldId: 'scaffold-react', currentRun: createBuildRun() };
    const install = (pkg: string) => decideCommandPolicy(session, { name: 'shell', args: { command: `npm install ${pkg}` } });
    for (let i = 0; i < 5; i++) expect(install(`dep-${i}`)).toBeNull();
    expect(install('framer-motion')?.allow).toBe(false);

    // The counters live on the build run; the next turn starts a fresh one.
    markBuildStarted(session);
    session.currentRun = createBuildRun();

    expect(install('framer-motion')).toBeNull();
  });
});
