import { describe, expect, it } from 'vitest';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

// @ts-expect-error — plain JS module
import {
  buildRepairEvidenceGuidance,
  buildRepairPrompt,
  createPostTimeoutRootRepairGuard,
  defaultStarterRootTarget,
  diffRepairSourceSnapshots,
  effectiveProjectType,
  getScaffoldRepairReminders,
  isLocalPreviewNavigationAbort,
  isTransientPreviewInfraFailure,
  previewInfraRetryDelaysFor,
  preserveQaFailedCandidate,
  pruneFailedCandidateSnapshots,
  prepareRepairConversation,
  reconcileStaleBuildErrorGate,
  recordInitialCandidate,
  initialRollbackTarget,
  repairModelTarget,
  addKaplayAreaForMissingOnClick,
  addKaplayAreasForOnClickHandlers,
  removeDuplicateKaplayComponentRadius,
  removeUnsupportedKaplaySolidComponents,
  replaceUnsupportedKaplayDrawRectSizeOptions,
  replaceInvalidKaplayFitScale,
  replaceUnsupportedKaplayCurveObjects,
  runRepairBuild,
  runRepairTypecheck,
  runControlledLiveNextTypecheck,
  restartLivePreviewServer,
  retrySmokeAfterControlledPreviewRestart,
  selectRepairTurnTools,
  selectPostTimeoutRootRepairTools,
  restorePreviewAfterRollback,
  snapshotRepairSource,
  nextAppRoutePaths,
  shouldRefreshLiveNextPreview,
  shouldRefreshLiveStaticPreview,
  shouldRestartPreviewForRouteFailure,
  smokePreviewWithInfraRetry,
  shouldTryDeterministicRepair,
  shouldTryModelRepair,
  shouldRetryMissingRouteNoOpRepair,
  shouldRetryUntouchedRootNoOpRepair,
  shouldUseFreshTimeoutRepairContext,
  shouldAttemptPostRepairBuild,
  shouldRebuildStaticOutputAfterRollback,
  shouldRunPostRepairBuild,
  shouldTypecheckLiveNextRepair,
  tryDeterministicBuildRepair,
  tryDeterministicBuildRepairSafely,
  validateAndRepair,
} from '../agent/buildRepairLoop.js';

describe('bounded repair tool surface', () => {
  it('keeps source and diagnostic tools while removing planning bookkeeping', () => {
    const tools = [
      'read_file',
      'write_file',
      'multi_edit',
      'shell',
      'propose_plan',
      'task_create',
      'task_update',
      'task_list',
    ].map((name) => ({ type: 'function', function: { name } }));

    expect(selectRepairTurnTools(tools).map((tool: any) => tool.function.name)).toEqual([
      'read_file',
      'write_file',
      'multi_edit',
      'shell',
    ]);
    expect(tools).toHaveLength(8);
  });

  it('offers only write_file for an untouched root after model timeout', () => {
    const tools = [
      'read_file',
      'write_file',
      'edit_file',
      'multi_edit',
      'shell',
      'task_create',
    ].map((name) => ({ type: 'function', function: { name } }));

    const rootTools = selectPostTimeoutRootRepairTools(tools, true, 'app/page.tsx');
    expect(rootTools.map((tool: any) => tool.function.name))
      .toEqual(['write_file']);
    expect(rootTools[0].function.description).toContain('do not read or discuss it first');
    expect(rootTools[0].function.parameters.properties.path.enum).toEqual(['app/page.tsx']);
    expect(selectPostTimeoutRootRepairTools(tools, false).map((tool: any) => tool.function.name))
      .toEqual(['read_file', 'write_file', 'edit_file', 'multi_edit', 'shell']);
  });
});

describe('preview infrastructure retries', () => {
  it('retries only transient proxy and dependency-server failures', () => {
    expect(isTransientPreviewInfraFailure({
      reason: 'browser-resource-error',
      evidence: '504 script http://preview/node_modules/.vite/deps/react.js\n502 stylesheet http://preview/app.css',
    })).toBe(true);
    expect(isTransientPreviewInfraFailure({
      reason: 'browser-route-error',
      evidence: '503 document http://preview/',
    })).toBe(true);
    expect(isTransientPreviewInfraFailure({
      reason: 'browser-resource-error',
      evidence: '404 image http://preview/assets/hero.webp',
    })).toBe(false);
    expect(isTransientPreviewInfraFailure({
      reason: 'browser-runtime-error',
      evidence: 'ReferenceError: app is not defined',
    })).toBe(false);
    const auditTimeout = {
      reason: 'browser-smoke-timeout',
      evidence: 'Browser smoke exceeded its 120000ms overall deadline.',
    };
    expect(isTransientPreviewInfraFailure(auditTimeout)).toBe(true);
    expect(previewInfraRetryDelaysFor(auditTimeout)).toHaveLength(1);
    expect(previewInfraRetryDelaysFor({ reason: 'browser-route-error' })).toHaveLength(2);
    expect(isTransientPreviewInfraFailure({
      reason: 'browser-smoke-failed',
      evidence: [
        'page.goto: Timeout 20000ms exceeded.',
        'Call log:',
        '  - navigating to "http://127.0.0.1:3001/preview/743e4d90/", waiting until "domcontentloaded"',
      ].join('\n'),
    })).toBe(true);
    expect(isTransientPreviewInfraFailure({
      reason: 'browser-smoke-failed',
      evidence: 'locator.click: Timeout 20000ms exceeded.',
    })).toBe(false);
    const localAbort = {
      reason: 'browser-smoke-failed',
      evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/example/accounts',
    };
    expect(isLocalPreviewNavigationAbort(localAbort)).toBe(true);
    expect(isTransientPreviewInfraFailure(localAbort)).toBe(true);
    expect(isLocalPreviewNavigationAbort({
      ...localAbort,
      evidence: 'page.goto: net::ERR_ABORTED at https://example.com/accounts',
    })).toBe(false);
  });

  it('restarts a Next dev server once for a root document 404 or 500', () => {
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-route-error',
        evidence: '500 document http://127.0.0.1:3001/preview/example/',
      },
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-route-error',
        evidence: '404 document http://127.0.0.1:3001/preview/example/',
      },
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-route-error',
        evidence: '404 document http://127.0.0.1:3001/preview/example/accounts',
      },
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(false);
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-route-error',
        evidence: '500 document http://127.0.0.1:3001/preview/example/',
      },
      projectType: 'built-frontend',
      devServerPort: 9001,
    })).toBe(false);
  });

  it('restarts a Next dev server once when its local preview is still blank', () => {
    const smoke = {
      reason: 'browser-content-error',
      evidence: 'blank or nearly empty route at http://127.0.0.1:3001/preview/example/',
    };
    expect(shouldRestartPreviewForRouteFailure({
      smoke,
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldRestartPreviewForRouteFailure({
      smoke,
      projectType: 'built-frontend',
      devServerPort: 9001,
    })).toBe(false);
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        ...smoke,
        evidence: 'stub content at http://127.0.0.1:3001/preview/example/: "Coming soon"',
      },
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(false);
  });

  it('restarts a Next dev server when its generated static assets are stale', () => {
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-resource-error',
        evidence: [
          '404 stylesheet http://127.0.0.1:3001/_next/static/css/app/layout.css?v=123',
          '404 script http://127.0.0.1:3001/_next/static/chunks/main-app.js?v=123',
        ].join('\n'),
      },
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-resource-error',
        evidence: '404 image http://127.0.0.1:3001/assets/hero.webp',
      },
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(false);
  });

  it('restarts a Next preview exactly once for a local navigation abort', async () => {
    const events: string[] = [];
    const first = {
      ok: false,
      reason: 'browser-smoke-failed',
      evidence: 'page.goto: net::ERR_ABORTED at http://localhost:3001/preview/example/accounts',
    };
    const result = await retrySmokeAfterControlledPreviewRestart({
      smoke: first,
      session: { devServerPort: 4173 },
      projectDir: '/tmp/project',
      projectType: 'nextjs',
      smokeOptions: { url: 'http://127.0.0.1:3001/preview/example/' },
      restart: async () => { events.push('restart'); },
      smokeFn: async () => {
        events.push('smoke');
        return { ok: false, reason: 'browser-smoke-failed', evidence: first.evidence };
      },
    });
    expect(events).toEqual(['restart', 'smoke']);
    expect(result).toMatchObject({ restarted: true, smoke: { ok: false } });
  });

  it('surfaces a controlled preview restart failure without retrying browser QA', async () => {
    let smokeCalls = 0;
    const result = await retrySmokeAfterControlledPreviewRestart({
      smoke: {
        ok: false,
        reason: 'browser-smoke-failed',
        evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/example/',
      },
      session: { devServerPort: 4173 },
      projectDir: '/tmp/project',
      projectType: 'nextjs',
      restart: async () => { throw new Error('next failed to start'); },
      smokeFn: async () => { smokeCalls += 1; return { ok: true }; },
    });
    expect(smokeCalls).toBe(0);
    expect(result).toMatchObject({
      restarted: false,
      smoke: { reason: 'preview-server-restart-failed', evidence: 'next failed to start' },
    });
  });

  it('propagates cancellation after the retry smoke instead of relabeling it', async () => {
    const abort = new Error('build cancelled');
    await expect(retrySmokeAfterControlledPreviewRestart({
      smoke: {
        ok: false,
        reason: 'browser-smoke-failed',
        evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/example/',
      },
      session: { devServerPort: 4173 },
      projectDir: '/tmp/project',
      projectType: 'nextjs',
      restart: async () => {},
      smokeFn: async () => ({ ok: true }),
      throwIfAborted: () => { throw abort; },
    })).rejects.toBe(abort);
  });

  it.each(['restart', 'smoke'] as const)(
    'propagates cancellation thrown during %s instead of relabeling it',
    async (phase) => {
      const abort = new Error('build cancelled');
      await expect(retrySmokeAfterControlledPreviewRestart({
        smoke: {
          ok: false,
          reason: 'browser-smoke-failed',
          evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/example/',
        },
        session: { devServerPort: 4173 },
        projectDir: '/tmp/project',
        projectType: 'nextjs',
        restart: async () => {
          if (phase === 'restart') throw abort;
        },
        smokeFn: async () => {
          if (phase === 'smoke') throw abort;
          return { ok: true };
        },
        throwIfAborted: () => { throw abort; },
      })).rejects.toBe(abort);
    },
  );

  it('joins a cold Next preview start after a local navigation abort without a known port', async () => {
    const smoke = {
      ok: false,
      reason: 'browser-smoke-failed',
      evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/example/',
    };
    expect(shouldRestartPreviewForRouteFailure({
      smoke,
      projectType: 'nextjs',
      devServerPort: null,
    })).toBe(true);

    const ensureCalls: unknown[] = [];
    const session = {
      projectId: 'example',
      scaffoldId: 'scaffold-next',
      devServerPort: null,
      serverPort: null,
    };
    const port = await restartLivePreviewServer({
      session,
      projectDir: '/tmp/project',
      ensure: async (options) => {
        ensureCalls.push(options);
        return { ok: true, port: 9023, restarted: false };
      },
    });

    expect(ensureCalls).toEqual([{
      projectId: 'example',
      projectDir: '/tmp/project',
      scaffoldId: 'scaffold-next',
    }]);
    expect(port).toBe(9023);
    expect(session.devServerPort).toBe(9023);
  });

  it('fails closed when a cold Next preview start never becomes ready', async () => {
    await expect(restartLivePreviewServer({
      session: {
        projectId: 'example',
        scaffoldId: 'scaffold-next',
        devServerPort: null,
      },
      projectDir: '/tmp/project',
      ensure: async () => ({ ok: false, reason: 'start-failed' }),
    })).rejects.toThrow('start-failed');
  });

  it('does not restart a non-Next or remote navigation abort', async () => {
    let restartCalls = 0;
    const smoke = {
      ok: false,
      reason: 'browser-smoke-failed',
      evidence: 'page.goto: net::ERR_ABORTED at https://example.com/app',
    };
    const result = await retrySmokeAfterControlledPreviewRestart({
      smoke,
      session: { devServerPort: 4173 },
      projectType: 'built-frontend',
      restart: async () => { restartCalls += 1; },
    });
    expect(restartCalls).toBe(0);
    expect(result).toEqual({ smoke, restarted: false });
  });

  it('restarts a Vite preview when optimized dependencies stay unavailable', () => {
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-resource-error',
        evidence: [
          '504 script http://127.0.0.1:3001/preview/example/node_modules/.vite/deps/react-dom_client.js?v=123',
          '502 stylesheet http://127.0.0.1:3001/preview/example/node_modules/.vite/deps/app.css?v=123',
        ].join('\n'),
      },
      projectType: 'built-frontend',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldRestartPreviewForRouteFailure({
      smoke: {
        reason: 'browser-resource-error',
        evidence: '404 image http://127.0.0.1:3001/preview/example/assets/hero.webp',
      },
      projectType: 'built-frontend',
      devServerPort: 9001,
    })).toBe(false);
  });

});

describe('deterministic repair budget', () => {
  it('does not retain the removed last-repair bookkeeping variable', async () => {
    const source = await fs.readFile(path.join(process.cwd(), 'agent', 'buildRepairLoop.js'), 'utf8');

    expect(source).not.toContain('lastRepairUsedModel');
    expect(source).not.toContain('exhaustedDeterministicRepairUsed');
    expect(source).toContain('Math.min(env.MAX_REPAIR_ATTEMPTS, 2)');
  });

  it('keeps one model repair available after one deterministic cleanup pass', () => {
    expect(shouldTryDeterministicRepair({
      repairAttempt: 1,
      maxRepairAttempts: 1,
      deterministicRepairAttempts: 1,
    })).toBe(true);
    expect(shouldTryModelRepair({
      repairAttempt: 1,
      maxRepairAttempts: 1,
      modelRepairAttempts: 0,
    })).toBe(true);
    expect(shouldTryModelRepair({
      repairAttempt: 2,
      maxRepairAttempts: 1,
      modelRepairAttempts: 1,
    })).toBe(false);
  });

  it('caps each budget by its own counter', () => {
    expect(shouldTryDeterministicRepair({
      repairAttempt: 2,
      maxRepairAttempts: 1,
      deterministicRepairAttempts: 2,
    })).toBe(false);
    expect(shouldTryModelRepair({
      repairAttempt: 2,
      maxRepairAttempts: 1,
      modelRepairAttempts: 1,
    })).toBe(false);
  });

  it('keeps the full model budget available after deterministic passes (no starvation)', () => {
    // Three deterministic passes used to push repairAttempt past the shared
    // ceiling and lock the model out with modelRepairAttempts still at 0 —
    // the build failed without the model ever seeing the problem.
    expect(shouldTryModelRepair({
      repairAttempt: 3,
      maxRepairAttempts: 2,
      modelRepairAttempts: 0,
    })).toBe(true);
    expect(shouldTryDeterministicRepair({
      repairAttempt: 3,
      maxRepairAttempts: 2,
      deterministicRepairAttempts: 3,
    })).toBe(false);
    // And model passes must not eat the deterministic budget either.
    expect(shouldTryDeterministicRepair({
      repairAttempt: 2,
      maxRepairAttempts: 2,
      deterministicRepairAttempts: 1,
    })).toBe(true);
  });

  it('does not exceed the two-call model budget', () => {
    expect(shouldTryModelRepair({
      repairAttempt: 1,
      maxRepairAttempts: 2,
      modelRepairAttempts: 0,
    })).toBe(true);
    expect(shouldTryModelRepair({
      repairAttempt: 2,
      maxRepairAttempts: 2,
      modelRepairAttempts: 1,
    })).toBe(true);
    expect(shouldTryModelRepair({
      repairAttempt: 3,
      maxRepairAttempts: 2,
      modelRepairAttempts: 2,
    })).toBe(false);
  });

  it('uses only the remaining model slot for a timed-out untouched-root no-op', () => {
    const warnings = [
      'The default Next.js starter is still the root page - replace app/page.tsx with the requested experience before completing the build',
    ];
    const base = {
      warnings,
      deterministicRecoveryReason: 'validate-files-after-model-timeout',
      modelRepairAttempts: 1,
      maxRepairAttempts: 2,
    };

    expect(shouldRetryUntouchedRootNoOpRepair(base)).toBe(true);
    expect(shouldRetryUntouchedRootNoOpRepair({ ...base, retryUsed: true })).toBe(false);
    expect(shouldRetryUntouchedRootNoOpRepair({ ...base, modelRepairAttempts: 2 })).toBe(false);
    expect(shouldRetryUntouchedRootNoOpRepair({
      ...base,
      deterministicRecoveryReason: 'ordinary-build-repair',
    })).toBe(false);
    expect(shouldRetryUntouchedRootNoOpRepair({
      ...base,
      warnings: ['npm run build failed: syntax error'],
    })).toBe(false);
  });

  it('uses only the remaining model slot for a browser-reported missing-route no-op', () => {
    const base = {
      warnings: [
        'Browser preview check failed: browser-route-error - 404 document http://127.0.0.1:3001/preview/example/cart\n404 document http://127.0.0.1:3001/preview/example/product/p-001',
      ],
      modelRepairAttempts: 1,
      maxRepairAttempts: 2,
    };

    expect(shouldRetryMissingRouteNoOpRepair(base)).toBe(true);
    expect(shouldRetryMissingRouteNoOpRepair({ ...base, retryUsed: true })).toBe(false);
    expect(shouldRetryMissingRouteNoOpRepair({ ...base, modelRepairAttempts: 2 })).toBe(false);
    expect(shouldRetryMissingRouteNoOpRepair({
      ...base,
      warnings: ['Browser preview check failed: browser-route-error - navigation failed'],
    })).toBe(false);
    expect(shouldRetryMissingRouteNoOpRepair({
      ...base,
      warnings: ['npm run build failed: syntax error'],
    })).toBe(false);
  });
});

describe('buildRepairLoop subprocesses', () => {
  it('keeps the backend event loop responsive during controlled rebuilds', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repair-build-'));
    let ticks = 0;
    const heartbeat = setInterval(() => { ticks += 1; }, 10);

    try {
      await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
        private: true,
        scripts: {
          build: 'node -e "setTimeout(() => {}, 180)"',
        },
      }));

      await runRepairBuild(dir, { timeoutMs: 5_000 });
      expect(ticks).toBeGreaterThanOrEqual(5);
    } finally {
      clearInterval(heartbeat);
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps live Next repair verification to TypeScript instead of a production build', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repair-typecheck-'));
    try {
      await fs.mkdir(path.join(dir, 'node_modules', '.bin'), { recursive: true });
      const executable = path.join(dir, 'node_modules', '.bin', 'tsc');
      await fs.writeFile(executable, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
      await expect(runRepairTypecheck(dir, { timeoutMs: 5_000 })).resolves.toBeDefined();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('uses a hoisted TypeScript binary from a contained monorepo app cwd', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repair-monorepo-typecheck-'));
    try {
      const appDir = path.join(dir, 'apps', 'www');
      await fs.mkdir(appDir, { recursive: true });
      await fs.mkdir(path.join(dir, 'node_modules', '.bin'), { recursive: true });
      const executable = path.join(dir, 'node_modules', '.bin', 'tsc');
      await fs.writeFile(
        executable,
        `#!/bin/sh\ntest "$PWD" = "${appDir}"\ntest "$1" = "--noEmit"\n`,
        { mode: 0o755 },
      );
      await expect(runRepairTypecheck(dir, {
        timeoutMs: 5_000,
        workingDir: appDir,
      })).resolves.toBeDefined();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('Next App Router repair artifacts', () => {
  it('stops preview, restarts to regenerate route types, then typechecks after route deletion', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-route-repair-'));
    try {
      const route = path.join(dir, 'app', '(admin)', 'orders', 'page.tsx');
      const validator = path.join(dir, '.next', 'types', 'validator.ts');
      const cacheSentinel = path.join(dir, '.next', 'cache', 'sentinel');
      await fs.mkdir(path.dirname(route), { recursive: true });
      await fs.mkdir(path.dirname(validator), { recursive: true });
      await fs.mkdir(path.dirname(cacheSentinel), { recursive: true });
      await fs.writeFile(route, 'export default function Page() { return null; }');
      await fs.writeFile(validator, 'type Stale = "/admin/orders";');
      await fs.writeFile(cacheSentinel, 'preserve');

      const beforeRoutes = nextAppRoutePaths([
        { path: 'app/layout.tsx' },
        { path: 'app/(admin)/orders/page.tsx' },
        { path: 'src/App.tsx' },
      ]);
      await fs.rm(path.join(dir, 'app', '(admin)'), { recursive: true });
      const events: string[] = [];
      const session = {
        projectId: 'project-1',
        devServerPort: 4173,
        serverPort: 4173,
        scaffoldId: 'scaffold-next',
      };
      const result = await runControlledLiveNextTypecheck({
        projectDir: dir,
        session,
        beforeRoutes,
        afterFiles: [{ path: 'app/layout.tsx' }, { path: 'src/App.tsx' }],
        loadManifest: async () => ({ previewCwd: '.', previewCommand: 'npm run dev' }),
        stop: async () => {
          events.push('stop');
          await expect(fs.access(validator)).resolves.toBeUndefined();
        },
        start: async (projectId, projectDir, port, options) => {
          events.push('start');
          expect({ projectId, projectDir, port }).toEqual({
            projectId: 'project-1',
            projectDir: dir,
            port: 4173,
          });
          expect(options.manifest.previewCwd).toBe('.');
          await expect(fs.access(validator)).rejects.toThrow();
          await fs.mkdir(path.dirname(validator), { recursive: true });
          await fs.writeFile(validator, 'type Current = "/";');
          return 4174;
        },
        typecheck: async (projectDir, options) => {
          events.push('typecheck');
          expect(projectDir).toBe(dir);
          expect(options.workingDir).toBe(await fs.realpath(dir));
          expect(await fs.readFile(validator, 'utf-8')).toContain('Current');
        },
      });

      expect(result).toMatchObject({ changed: true, invalidated: true, restarted: true });
      expect(events).toEqual(['stop', 'start', 'typecheck']);
      expect(session.devServerPort).toBe(4174);
      await expect(fs.access(cacheSentinel)).resolves.toBeUndefined();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('preserves generated artifacts when the App Router route set is unchanged', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-route-stable-'));
    try {
      const validator = path.join(dir, '.next', 'types', 'validator.ts');
      await fs.mkdir(path.dirname(validator), { recursive: true });
      await fs.writeFile(validator, 'type Current = "/admin";');
      const files = [{ path: 'app/(admin)/page.tsx' }, { path: 'src/App.tsx' }];
      const events: string[] = [];
      const result = await runControlledLiveNextTypecheck({
        projectDir: dir,
        session: { projectId: 'project-2', devServerPort: 4173 },
        beforeRoutes: nextAppRoutePaths(files),
        afterFiles: files,
        stop: async () => { events.push('stop'); },
        start: async () => { events.push('start'); return 4173; },
        typecheck: async () => { events.push('typecheck'); },
      });

      expect(result).toMatchObject({ changed: false, invalidated: false, restarted: false });
      expect(events).toEqual(['typecheck']);
      await expect(fs.access(validator)).resolves.toBeUndefined();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('restarts the live preview even when route type invalidation fails', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-route-failure-'));
    try {
      const events: string[] = [];
      await expect(runControlledLiveNextTypecheck({
        projectDir: dir,
        session: { projectId: 'project-3', devServerPort: 4173 },
        beforeRoutes: ['app/(admin)/page.tsx'],
        afterFiles: [{ path: 'app/page.tsx' }],
        loadManifest: async () => null,
        stop: async () => { events.push('stop'); },
        invalidate: async () => {
          events.push('invalidate');
          throw new Error('invalidation failed');
        },
        typecheck: async () => { events.push('typecheck'); },
        start: async () => { events.push('start'); return 4173; },
      })).rejects.toThrow('invalidation failed');
      expect(events).toEqual(['stop', 'invalidate', 'start']);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('surfaces both invalidation and restart failures', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-route-combined-failure-'));
    try {
      await expect(runControlledLiveNextTypecheck({
        projectDir: dir,
        session: { projectId: 'project-4', devServerPort: 4173 },
        beforeRoutes: ['app/(admin)/page.tsx'],
        afterFiles: [{ path: 'app/page.tsx' }],
        stop: async () => {},
        invalidate: async () => { throw new Error('invalidation failed'); },
        start: async () => { throw new Error('restart failed'); },
      })).rejects.toThrow('invalidation failed\nPreview restart also failed: restart failed');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('uses the contained manifest cwd for a Next 14 monorepo preview', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-monorepo-repair-'));
    try {
      const appDir = path.join(dir, 'apps', 'www');
      const validator = path.join(appDir, '.next', 'types', 'validator.ts');
      const appCache = path.join(appDir, '.next', 'cache', 'sentinel');
      const rootTypes = path.join(dir, '.next', 'types', 'root-sentinel.ts');
      await fs.mkdir(path.dirname(validator), { recursive: true });
      await fs.mkdir(path.dirname(appCache), { recursive: true });
      await fs.mkdir(path.dirname(rootTypes), { recursive: true });
      await fs.writeFile(validator, 'type Stale = "/old";');
      await fs.writeFile(appCache, 'preserve');
      await fs.writeFile(rootTypes, 'preserve root');

      const events: string[] = [];
      const manifest = {
        previewCwd: 'apps/www',
        previewCommand: 'npx next dev -H 0.0.0.0 -p $PORT',
        buildOutput: 'apps/www/.next',
      };
      const result = await runControlledLiveNextTypecheck({
        projectDir: dir,
        session: {
          projectId: 'next-monorepo',
          devServerPort: 4173,
          scaffoldId: 'scaffold-next',
        },
        beforeRoutes: ['apps/www/app/(app)/page.tsx'],
        afterFiles: [{ path: 'apps/www/app/page.tsx' }],
        loadManifest: async () => manifest,
        stop: async () => { events.push('stop'); },
        start: async (_projectId, projectDir, _port, options) => {
          events.push('start');
          expect(projectDir).toBe(dir);
          expect(options.manifest).toBe(manifest);
          await expect(fs.access(validator)).rejects.toThrow();
          await fs.mkdir(path.dirname(validator), { recursive: true });
          await fs.writeFile(validator, 'type Current = "/";');
          return 4173;
        },
        typecheck: async (projectDir, options) => {
          events.push('typecheck');
          expect(projectDir).toBe(dir);
          expect(options.workingDir).toBe(await fs.realpath(appDir));
          expect(await fs.readFile(validator, 'utf-8')).toContain('Current');
        },
      });

      expect(events).toEqual(['stop', 'start', 'typecheck']);
      expect(result).toMatchObject({
        changed: true,
        invalidated: true,
        restarted: true,
        runtimeDir: await fs.realpath(appDir),
      });
      await expect(fs.access(appCache)).resolves.toBeUndefined();
      await expect(fs.access(rootTypes)).resolves.toBeUndefined();
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects a manifest preview cwd that resolves outside the project', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-preview-cwd-'));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'next-preview-outside-'));
    try {
      await fs.symlink(outside, path.join(dir, 'linked-app'));
      const events: string[] = [];
      await expect(runControlledLiveNextTypecheck({
        projectDir: dir,
        session: {
          projectId: 'unsafe-preview-cwd',
          devServerPort: 4173,
          scaffoldId: 'scaffold-next',
        },
        beforeRoutes: ['app/(admin)/page.tsx'],
        afterFiles: [{ path: 'app/page.tsx' }],
        loadManifest: async () => ({ previewCwd: 'linked-app' }),
        stop: async () => { events.push('stop'); },
        start: async () => { events.push('start'); return 4173; },
        typecheck: async () => { events.push('typecheck'); },
      })).rejects.toThrow('resolves outside project root');
      expect(events).toEqual([]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
      await fs.rm(outside, { recursive: true, force: true });
    }
  });
});

describe('external font references are no longer rewritten', () => {
  it('leaves font-service links in customer source untouched', async () => {
    // The deleted stripper permanently rewrote customer CSS/HTML to satisfy
    // a sandbox limitation. External resource failures are advisory now, so
    // shipped source keeps the fonts the user asked for.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'font-keep-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const html = '<link href="https://fonts.googleapis.com/css2?family=Inter" rel="stylesheet"><main>App</main>';
      await fs.writeFile(path.join(dir, 'index.html'), html);
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-react' },
        projectDir: dir,
        warnings: ['dist/index.html references an external font service (https://fonts.googleapis.com).'],
      });
      expect(result.applied).toBe(false);
      await expect(fs.readFile(path.join(dir, 'index.html'), 'utf-8')).resolves.toBe(html);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('buildRepairLoop cancellation', () => {
  it('does not start validation when the build signal is already aborted', async () => {
    const abortController = new AbortController();
    abortController.abort({ code: 'user-cancelled', message: 'Build stopped by user.' });

    await expect(validateAndRepair({
      projectDir: process.cwd(),
      projectId: 'cancelled-project',
      abortController,
    }, () => {}, false, [])).rejects.toMatchObject({
      name: 'AbortError',
      message: 'Build stopped by user.',
    });
  });
});

describe('buildRepairLoop scaffold repair guidance', () => {
  it('targets the exact GUI runtime and responsive root causes', () => {
    const prompt = buildRepairPrompt({
      warnings: [
        'kaplay-scale-without-component',
        'invalid-kaplay-scalar-scale-assignment',
        'invalid-kaplay-scalar-lerp',
        'invalid-kaplay-visible-property',
        'kaplay-angle-without-component',
        'invalid-kaplay-hidden-component-assignment',
        'next-server-component-event-handler',
        'Browser preview check failed: browser-layout-quality-error — mobile horizontal overflow at /: document scrollWidth is 403px in a 375px viewport',
      ],
    });
    expect(prompt).toContain('KAPLAY scale ownership');
    expect(prompt).toContain('KAPLAY scalar scaling');
    expect(prompt).toContain('KAPLAY scalar interpolation');
    expect(prompt).toContain('KAPLAY visibility');
    expect(prompt).toContain('Next server/client boundary');
    expect(prompt).toContain('Responsive viewport overflow');
    expect(prompt).toContain('widest visible element');
    expect(prompt).toContain('do not conceal the failure');
  });

  it('escalates failed Qwen QA repairs to Pro instead of saturated D4F', () => {
    expect(repairModelTarget({
      provider: 'codebase-qwen',
      model: 'q27fp8',
    })).toEqual({
      provider: 'deepseek',
      model: 'deepseek-v4-pro',
    });
  });

  it('escalates failed D4F QA repairs to Pro', () => {
    expect(repairModelTarget({
      provider: 'codebase',
      model: 'd4f',
    })).toEqual({
      provider: 'deepseek',
      model: 'deepseek-v4-pro',
    });
  });

  it('keeps the repair on the current model when the escalation provider is unhealthy (H3)', () => {
    expect(repairModelTarget(
      { provider: 'codebase', model: 'd4f' },
      { isProviderHealthy: (providerId) => providerId !== 'deepseek' },
    )).toEqual({
      provider: 'codebase',
      model: 'd4f',
      escalationSkipped: 'provider-unhealthy',
    });
    expect(repairModelTarget(
      { provider: 'codebase', model: 'd4f' },
      { isProviderHealthy: () => true },
    )).toEqual({ provider: 'deepseek', model: 'deepseek-v4-pro' });
  });

  it('makes an untouched React root the first repair edit and skips the misleading generic check', () => {
    const warning = 'The default React starter is still the root app — replace src/App.tsx with the requested experience before completing the build';
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [{ path: 'src/App.tsx' }],
      warnings: [warning],
    });

    expect(defaultStarterRootTarget([warning])).toBe('src/App.tsx');
    expect(prompt).toContain('ROOT REPLACEMENT FIRST');
    expect(prompt).toContain('Replace `src/App.tsx` as your first source edit');
    expect(prompt).toContain('Do not create or edit supporting files until the root no longer contains the starter UI');
    expect(prompt).not.toContain('DIAGNOSTIC FIRST');
    expect(prompt.match(/npm run codebase:check/g)).toHaveLength(1);
    expect(prompt).toContain('skip `npm run codebase:check`');
  });

  it('includes salvaged source paths in a post-timeout untouched-root repair', () => {
    const prompt = buildRepairPrompt({
      session: {
        scaffoldId: 'scaffold-react',
        projectType: 'built-frontend',
        currentRoutingReceipt: {
          deterministicRecovery: { reason: 'validate-files-after-model-timeout' },
        },
      },
      files: [
        { path: 'src/App.tsx' },
        { path: 'src/features/dashboard.tsx' },
        { path: 'src/lib/store.tsx' },
        { path: 'dist/assets/app.js' },
      ],
      warnings: ['The default React starter is still the root app — replace src/App.tsx with the requested experience before completing the build'],
    });

    expect(prompt).toContain('POST-TIMEOUT SALVAGED SOURCE INVENTORY');
    expect(prompt).toContain('- src/features/dashboard.tsx');
    expect(prompt).toContain('- src/lib/store.tsx');
    expect(prompt).not.toContain('- src/App.tsx');
    expect(prompt).not.toContain('dist/assets/app.js');
    expect(prompt).toContain('Do not read, search, run commands, or explain first');
    expect(prompt).toContain('call `write_file` now for `src/App.tsx`');
    expect(prompt).toContain('complete, self-contained requested root');
    expect(prompt).not.toContain('export search');
  });

  it('enforces the named root as the first post-timeout source mutation', () => {
    const guard = createPostTimeoutRootRepairGuard({
      enabled: true,
      targetPath: 'src/App.tsx',
    });

    expect(guard({ name: 'read_file', args: { path: './src/App.tsx' } })?.reason)
      .toBe('post-timeout-root-first');
    expect(guard({ name: 'read_file', args: { path: './src/App.tsx' } })?.message)
      .toMatch(/^Error: REFUSED:/);
    expect(guard({ name: 'search_files', args: { query: 'export function' } })?.reason)
      .toBe('post-timeout-root-first');
    expect(guard({ name: 'read_file', args: { path: 'src/features/dashboard.tsx' } })?.allow).toBe(false);
    expect(guard({ name: 'shell', args: { command: 'npm run codebase:check' } })?.allow).toBe(false);
    expect(guard({ name: 'write_file', args: { path: 'src/features/layout.tsx' } })?.allow).toBe(false);
    expect(guard({ name: 'multi_edit', args: { edits: [{ path: './src/App.tsx' }] } })).toBeNull();
    expect(guard({ name: 'edit_file', args: { path: 'src/App.tsx' } })).toBeNull();
    expect(guard({
      name: 'multi_edit',
      args: { edits: [{ path: 'src/App.tsx' }, { path: 'src/features/layout.tsx' }] },
    })?.allow).toBe(false);
  });

  it('does not gate ordinary repairs', () => {
    const guard = createPostTimeoutRootRepairGuard({ enabled: false, targetPath: 'src/App.tsx' });
    expect(guard({ name: 'read_file', args: { path: 'src/features/dashboard.tsx' } })).toBeNull();
    expect(guard({ name: 'write_file', args: { path: 'src/features/layout.tsx' } })).toBeNull();
  });

  it('uses a fresh compact conversation for the first post-timeout repair', async () => {
    const oldConversation = {
      messages: Array.from({ length: 50 }, () => ({ role: 'assistant', content: 'stale build output' })),
      addMessage(message: unknown) { this.messages.push(message); },
    };
    const session = {
      conversation: oldConversation,
      originalPrompt: 'Build the requested collaborative workspace.',
      scaffoldId: 'scaffold-react',
      projectId: 'project-1',
      userId: 'user-1',
      currentRoutingReceipt: {
        deterministicRecovery: { reason: 'validate-files-after-model-timeout' },
      },
    };

    expect(shouldUseFreshTimeoutRepairContext(session)).toBe(true);
    const conversation = await prepareRepairConversation({
      session,
      projectDir: '/tmp/project-1',
      repairTarget: { model: 'deepseek-v4-pro' },
      repairPrompt: 'Replace src/App.tsx first.',
      buildSystemPromptFn: async () => 'repair system prompt',
      getContextWindowFn: () => 64_000,
    });

    expect(conversation).not.toBe(oldConversation);
    expect(conversation.messages).toEqual([
      { role: 'system', content: 'repair system prompt' },
      {
        role: 'user',
        content: expect.stringContaining('ORIGINAL REQUEST (preserve this intent while repairing):'),
      },
    ]);
    expect(conversation.messages[1].content).toContain('Build the requested collaborative workspace.');
    expect(conversation.messages[1].content).toContain('Replace src/App.tsx first.');
    expect(session.conversation).toBe(conversation);
    expect(session._timeoutRepairContextReceipt).toBe(session.currentRoutingReceipt);
    expect(shouldUseFreshTimeoutRepairContext(session)).toBe(false);

    const second = await prepareRepairConversation({
      session,
      projectDir: '/tmp/project-1',
      repairTarget: { model: 'deepseek-v4-pro' },
      repairPrompt: 'Fix the remaining type error.',
    });
    expect(second).toBe(conversation);
    expect(conversation.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Fix the remaining type error.',
    });

    session.currentRoutingReceipt = {
      deterministicRecovery: { reason: 'validate-files-after-model-timeout' },
    };
    expect(shouldUseFreshTimeoutRepairContext(session)).toBe(true);
  });

  it('keeps the existing conversation for ordinary repairs', async () => {
    const messages: unknown[] = [];
    const conversation = { messages, addMessage(message: unknown) { messages.push(message); } };
    const session = { conversation, currentRoutingReceipt: {} };

    const result = await prepareRepairConversation({
      session,
      repairPrompt: 'Fix the warning.',
    });

    expect(result).toBe(conversation);
    expect(messages).toEqual([{ role: 'user', content: 'Fix the warning.' }]);
  });

  it('uses a fresh compact conversation for an ordinary untouched-root repair', async () => {
    const oldConversation = {
      messages: [{ role: 'assistant', content: 'stale initial generation and tool intent' }],
      addMessage(message: unknown) { this.messages.push(message); },
    };
    const session = {
      conversation: oldConversation,
      originalPrompt: 'Build the requested Next.js landing page.',
      scaffoldId: 'scaffold-next',
      projectId: 'project-next',
      userId: 'user-next',
      currentRoutingReceipt: {},
    };

    const conversation = await prepareRepairConversation({
      session,
      projectDir: '/tmp/project-next',
      repairTarget: { model: 'deepseek-v4-pro' },
      repairPrompt: 'Write app/page.tsx now.',
      forceFreshContext: true,
      buildSystemPromptFn: async () => 'repair system prompt',
      getContextWindowFn: () => 64_000,
    });

    expect(conversation).not.toBe(oldConversation);
    expect(conversation.messages).toHaveLength(2);
    expect(conversation.messages[1].content).toContain('Build the requested Next.js landing page.');
    expect(conversation.messages[1].content).toContain('Write app/page.tsx now.');

    const second = await prepareRepairConversation({
      session,
      repairPrompt: 'Fix the remaining compile error.',
      forceFreshContext: true,
    });
    expect(second).toBe(conversation);
    expect(conversation.messages.at(-1)).toEqual({
      role: 'user',
      content: 'Fix the remaining compile error.',
    });
  });

  it('starts each bounded repair attempt from a fresh compact context', async () => {
    const oldConversation = {
      messages: Array.from({ length: 80 }, () => ({ role: 'assistant', content: 'stale generation transcript' })),
      addMessage(message: unknown) { this.messages.push(message); },
    };
    const session = {
      conversation: oldConversation,
      originalPrompt: 'Build a repair cafe dashboard.',
      scaffoldId: 'scaffold-vanilla',
      projectId: 'project-vanilla',
      userId: 'user-vanilla',
      currentRoutingReceipt: {},
    };
    let promptBuilds = 0;
    const buildSystemPromptFn = async () => {
      promptBuilds += 1;
      return `repair system prompt ${promptBuilds}`;
    };

    const first = await prepareRepairConversation({
      session,
      projectDir: '/tmp/project-vanilla',
      repairTarget: { model: 'deepseek-v4-pro' },
      repairPrompt: 'Fix the create workflow.',
      forceFreshContext: true,
      repairAttempt: 1,
      buildSystemPromptFn,
      getContextWindowFn: () => 64_000,
    });
    const second = await prepareRepairConversation({
      session,
      projectDir: '/tmp/project-vanilla',
      repairTarget: { model: 'deepseek-v4-pro' },
      repairPrompt: 'Fix the search workflow.',
      forceFreshContext: true,
      repairAttempt: 2,
      buildSystemPromptFn,
      getContextWindowFn: () => 64_000,
    });

    expect(first).not.toBe(oldConversation);
    expect(second).not.toBe(first);
    expect(promptBuilds).toBe(2);
    expect(first.messages).toHaveLength(2);
    expect(second.messages).toHaveLength(2);
    expect(second.messages[1].content).toContain('Build a repair cafe dashboard.');
    expect(second.messages[1].content).toContain('Fix the search workflow.');
  });

  it('makes an untouched Next.js root the first repair edit', () => {
    const warning = 'The default Next.js starter is still the root page — replace app/page.tsx with the requested experience before completing the build';
    const prompt = buildRepairPrompt({
      session: { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      files: [{ path: 'app/page.tsx' }],
      warnings: [warning],
    });

    expect(defaultStarterRootTarget([warning])).toBe('app/page.tsx');
    expect(prompt).toContain('ROOT REPLACEMENT FIRST');
    expect(prompt).toContain('Replace `app/page.tsx` as your first source edit');
    expect(prompt).not.toContain('DIAGNOSTIC FIRST');
    expect(prompt).toContain('skip `npm run codebase:check`');
    expect(prompt).toContain('Do not read, search, run commands, or explain first');
    expect(prompt).toContain('call `write_file` now for `app/page.tsx`');
  });

  it('derives the effective project type from scaffoldId before stale session metadata', () => {
    expect(effectiveProjectType({
      projectType: 'built-frontend',
      scaffoldId: 'scaffold-next',
    })).toBe('nextjs');
  });

  it('uses typecheck-only verification for a running Next preview repair', () => {
    expect(shouldTypecheckLiveNextRepair({
      scaffoldId: 'scaffold-next',
      projectType: 'built-frontend',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldTypecheckLiveNextRepair({
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: null,
    })).toBe(false);
  });

  it('refreshes a live Next preview before QA but not filesystem harnesses', () => {
    expect(shouldRefreshLiveNextPreview({
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 9001,
    })).toBe(true);
    expect(shouldRefreshLiveNextPreview({
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 9001,
      _harnessMode: true,
    })).toBe(false);
    expect(shouldRefreshLiveNextPreview({
      scaffoldId: 'scaffold-react',
      projectType: 'built-frontend',
      devServerPort: 9001,
    })).toBe(false);
  });

  it('refreshes static customer previews at a validated checkpoint but not filesystem harnesses', () => {
    expect(shouldRefreshLiveStaticPreview({
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
    })).toBe(true);
    expect(shouldRefreshLiveStaticPreview({
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
      _harnessMode: true,
    })).toBe(false);
    expect(shouldRefreshLiveStaticPreview({
      scaffoldId: 'scaffold-react',
      projectType: 'built-frontend',
    })).toBe(false);
  });

  it('schedules a controlled production rebuild for Next.js repairs', () => {
    expect(shouldRunPostRepairBuild({
      projectType: 'nextjs',
      scaffoldId: 'scaffold-next',
    })).toBe(true);
  });

  it('uses scaffold metadata when stale session metadata says built-frontend but scaffold is Next.js', () => {
    expect(shouldRunPostRepairBuild({
      projectType: 'built-frontend',
      scaffoldId: 'scaffold-next',
    })).toBe(true);
  });

  it('schedules a rebuild for static-output frontend repairs', () => {
    expect(shouldRunPostRepairBuild({
      projectType: 'built-frontend',
      scaffoldId: 'scaffold-react',
    })).toBe(true);
  });

  it('rebuilds static preview output after rollback only for static-output projects', () => {
    expect(shouldRebuildStaticOutputAfterRollback({
      projectType: 'built-frontend',
      scaffoldId: 'scaffold-react',
    })).toBe(true);
    expect(shouldRebuildStaticOutputAfterRollback({
      projectType: 'nextjs',
      scaffoldId: 'scaffold-next',
    })).toBe(false);
  });

  it('restarts a restored live Next preview and surfaces restart failures', async () => {
    const events: string[] = [];
    const session = {
      projectId: 'next-rollback',
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 4173,
    };
    await expect(restorePreviewAfterRollback({
      session,
      projectDir: '/tmp/next-rollback',
      restart: async () => { events.push('restart'); },
    })).resolves.toEqual({ ok: true, restarted: true });
    await expect(restorePreviewAfterRollback({
      session,
      projectDir: '/tmp/next-rollback',
      restart: async () => { throw new Error('restart unavailable'); },
    })).resolves.toEqual({ ok: false, restarted: false, error: 'restart unavailable' });
    expect(events).toEqual(['restart']);
  });

  it('does not restart a non-Next rollback without a static build', async () => {
    let restartCalls = 0;
    await expect(restorePreviewAfterRollback({
      session: { projectType: 'node-backend', devServerPort: 4173 },
      projectDir: '/tmp/backend',
      restart: async () => { restartCalls += 1; },
    })).resolves.toBeNull();
    expect(restartCalls).toBe(0);
  });

  it('uses Next.js-specific reminders instead of Vite dist/index.html guidance', () => {
    const reminders = getScaffoldRepairReminders({
      projectType: 'nextjs',
      scaffoldId: 'scaffold-next',
    }).join('\n');

    expect(reminders).toContain('Next.js App Router');
    expect(reminders).toContain('no source index.html');
    expect(reminders).toContain('DO NOT');
    expect(reminders).toContain('rm -rf .next');
    expect(reminders).toContain('controlled production build');
    expect(reminders).not.toContain('source index.html must reference source entry files');
  });

  it('uses no-build reminders for vanilla static repairs', () => {
    const reminders = getScaffoldRepairReminders({
      projectType: 'static',
      scaffoldId: 'scaffold-vanilla',
    }).join('\n');

    expect(reminders).toContain('no-build static scaffold');
    expect(reminders).toContain('There is no dist/ directory');
    expect(reminders).toContain('Do not add npm dependencies');
    expect(reminders).toContain('build scripts');
  });

  it('switches Next.js reminders to Pages Router when pages/index.tsx is present', () => {
    const reminders = getScaffoldRepairReminders(
      { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      [{ path: 'pages/index.tsx' }, { path: 'pages/_app.tsx' }],
    ).join('\n');

    expect(reminders).toContain('Next.js Pages Router');
    expect(reminders).toContain('pages/index.tsx');
    expect(reminders).toContain('pages/_app.tsx');
    expect(reminders).toContain('Do NOT add app/layout.tsx');
    expect(reminders).not.toContain('Next.js App Router scaffold');
  });

  it('keeps App Router reminders when only app/ entries are present', () => {
    const reminders = getScaffoldRepairReminders(
      { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      [{ path: 'app/layout.tsx' }, { path: 'app/page.tsx' }],
    ).join('\n');

    expect(reminders).toContain('Next.js App Router');
    expect(reminders).toContain('app/layout.tsx');
    expect(reminders).not.toContain('Pages Router');
  });

  it('detects monorepo pages router (apps/*/pages/index.tsx)', () => {
    const reminders = getScaffoldRepairReminders(
      { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      [{ path: 'apps/www/pages/index.tsx' }],
    ).join('\n');

    expect(reminders).toContain('Next.js Pages Router');
  });


  it('explains preview pathname normalization for hydration mismatches', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-runtime-error — A tree hydrated but some attributes did not match',
    ]).join('\n');

    expect(guidance).toContain('usePathname()');
    expect(guidance).toContain('/preview/<projectId>');
    expect(guidance).toContain('aria-current');
    expect(guidance).toContain('Math.random()');
    expect(guidance).toContain('Date.now()');
    expect(guidance).toContain('useEffect');
    expect(guidance).toContain('both its parser and formatter');
    expect(guidance).toContain('T00:00:00Z');
    expect(guidance).toContain('local midnight');
    expect(guidance).toContain('Do not hide this with `suppressHydrationWarning`');
  });


  it('explains prefix-safe SPA routing for blank Vite previews', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-content-error — blank or nearly empty route at /preview/example/',
    ]).join('\n');

    expect(guidance).toContain('/preview/<projectId>/');
    expect(guidance).toContain('BrowserRouter');
    expect(guidance).toContain('HashRouter');
    expect(guidance).toContain('TanStack code-based routing');
    expect(guidance).toContain('pathless route');
    expect(guidance).toContain('do not add a test');
    expect(guidance).toContain('Do not patch `dist/`');
  });

  it('requires every visible placeholder route to be completed', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-content-error — stub content at /pricing: "Coming soon"',
    ]).join('\n');

    expect(guidance).toContain('Placeholder content');
    expect(guidance).toContain('every URL');
    expect(guidance).toContain('do not hide or rename');
  });

  it('requires a responsive source fix for mobile viewport overflow', () => {
    const warnings = [
      'Browser preview check failed: browser-layout-quality-error — mobile clipped content at /preview/example/: button.cta extends 16px past the right edge of a 375px viewport',
    ];
    const guidance = buildRepairEvidenceGuidance(warnings).join('\n');

    expect(guidance).toContain('Responsive viewport overflow');
    expect(guidance).toContain('first edit');
    expect(guidance).toContain('at most one focused search/read');
    expect(guidance).toContain('do not start with `codebase:check`');
    expect(guidance).toContain('375px');
    expect(guidance).toContain('responsive stacking or wrapping');
    expect(guidance).toContain('visibly reachable action');
    expect(guidance).toContain('responsive declarations win the cascade');
    expect(guidance).toContain('do not conceal');
    expect(guidance).toContain('overflow: hidden');

    const prompt = buildRepairPrompt({
      session: { scaffoldId: 'scaffold-vanilla', projectType: 'static' },
      warnings,
    });
    expect(prompt).toContain('BROWSER-EVIDENCE SOURCE FIX FIRST');
    expect(prompt).toContain('skip `npm run codebase:check`');
    expect(prompt).toContain('do not run full lint');
    expect(prompt).toContain('touch unrelated files');
    expect(prompt).not.toContain('**FIRST**, run `npm run codebase:check`');
    expect(prompt).not.toContain('DIAGNOSTIC FIRST');
  });

  it('prioritizes every browser-reported missing Next route before auxiliary work', () => {
    const warnings = [
      'Browser preview check failed: browser-route-error — 404 document http://127.0.0.1:3001/preview/example/products\n404 document http://127.0.0.1:3001/preview/example/products/prod_kbd\n404 document http://127.0.0.1:3001/preview/example/cart',
    ];
    const guidance = buildRepairEvidenceGuidance(warnings).join('\n');

    expect(guidance).toContain('create source route files for every distinct 404 document URL');
    expect(guidance).toContain('before adding shared components');
    expect(guidance).toContain('app/<route>/page.tsx');
    expect(guidance).toContain('app/<route>/[id]/page.tsx');
  });

  it('keeps responsive guidance when runtime evidence is the primary browser failure', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-runtime-error — Invalid SVG attribute; tablet clipped content at /preview/example/: div.filters extends 28px past the right edge of a 768px viewport',
    ]).join('\n');

    expect(guidance).toContain('Responsive viewport overflow');
    expect(guidance).toContain('768px tablet');
    expect(guidance).toContain('first edit');
  });

  it('requires the same hard source fix for tablet overflow', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-layout-quality-error — tablet horizontal overflow at /preview/example/: document scrollWidth is 771px in a 768px viewport',
    ]).join('\n');

    expect(guidance).toContain('Responsive viewport overflow');
    expect(guidance).toContain('768px tablet');
    expect(guidance).toContain('do not conceal');
  });

  it('requires the same hard source fix for a tablet control clipped inside a scroller', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-layout-quality-error — tablet clipped control at /preview/example/: button.action "Resolve" extends 34px past the right edge of a 768px viewport',
    ]).join('\n');

    expect(guidance).toContain('Responsive viewport overflow');
    expect(guidance).toContain('768px tablet');
    expect(guidance).toContain('Preserve the control and its full label');
  });











  it('targets native DOM collection arguments for visible null sentinels', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-content-error — missing data rendered to users at /preview/example/: "null"',
    ]).join('\n');

    expect(guidance).toContain('Visible missing-data sentinel');
    expect(guidance).toContain('native `replaceChildren()` and `append()`');
    expect(guidance).toContain('`condition ? node : null`');
    expect(guidance).toContain('`replaceChildren(...nodes)`');
    expect(guidance).toContain('rendering leak at its DOM boundary');
  });

  it('targets the parent state invariant for a nested runtime property crash', () => {
    const guidance = buildRepairEvidenceGuidance([
      "Browser preview check failed: browser-runtime-error — TypeError: Cannot read properties of undefined (reading 'severity') at src/pages/dashboard.js:58:21",
    ]).join('\n');

    expect(guidance).toContain('Runtime state invariant');
    expect(guidance).toContain('state loader/defaults');
    expect(guidance).toContain('every sibling access');
    expect(guidance).toContain('Do not merely optional-chain');
  });


  it('explains recursive reactive store feedback loops', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-runtime-error — Store subscriber failed RangeError: Maximum call stack size exceeded at recomputeServiceHealth',
    ]).join('\n');

    expect(guidance).toContain('Reactive store feedback loop');
    expect(guidance).toContain('same store');
    expect(guidance).toContain('do not catch or suppress');
  });

  it('explains unsupported KAPLAY rgba draw colors', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-runtime-error — TypeError: k.rgba is not a function',
    ]).join('\n');

    expect(guidance).toContain('KAPLAY does not expose `k.rgba()`');
    expect(guidance).toContain('opacity: a');
  });

  it('explains exact KAPLAY radius ownership without discarding custom behavior', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-runtime-error — Error: Duplicate component property: "radius"',
    ]).join('\n');
    expect(guidance).toContain('`k.rect(..., { radius })`');
    expect(guidance).toContain('remove only a duplicate `radius`');
    expect(guidance).toContain('outline');
  });

  it('explains current KAPLAY body, draw, camera, and imported-module APIs', () => {
    const guidance = buildRepairEvidenceGuidance([
      'invalid-kaplay-draw-rect-size: drawRect requires width and height at src/enemy.js',
      'invalid-kaplay-is-ground: player.isGround is not a function at src/player.js',
      'invalid-kaplay-is-touching: enemy.isTouching is not a function at src/enemy.js',
      'invalid-kaplay-follow-call: cam.follow is not a function at src/game.js',
      'Requested a playable game; interaction failed.',
      'Browser preview check failed: browser-runtime-error — TypeError at src/enemy.js:55',
    ]).join('\n');
    expect(guidance).toContain('`k.drawRect({ ..., width, height })`');
    expect(guidance).toContain('`isGrounded()`');
    expect(guidance).toContain('`collision.isLeft()`/`collision.isRight()`');
    expect(guidance).toContain('`k.setCamPos(...)`');
    expect(guidance).toContain('src/player.js');
    expect(guidance).toContain('src/enemy.js');
  });

  it('explains row-major KAPLAY grid bounds without hiding the write', () => {
    const guidance = buildRepairEvidenceGuidance([
      'kaplay-grid-index-out-of-bounds: g[3][1] writes outside empty(3, 4)',
      "Browser preview check failed: Cannot set properties of undefined (setting '1')",
    ]).join('\n');
    expect(guidance).toContain('`empty(rows, cols)`');
    expect(guidance).toContain('`grid[row][col]`');
    expect(guidance).toContain('swapped row/column');
    expect(guidance).toContain('do not hide the crash with optional chaining');
  });

  it('explains actionable Next server-render and useSearchParams failures', () => {
    const guidance = buildRepairEvidenceGuidance([
      'ReferenceError: location is not defined',
      'useSearchParams() should be wrapped in a suspense boundary at page "/orders"',
    ]).join('\n');

    expect(guidance).toContain('do not exist while Next renders on the server');
    expect(guidance).toContain('useEffect');
    expect(guidance).toContain('<Suspense');
    expect(guidance).toContain('Adding `force-dynamic` does not satisfy');
  });

  it('explains how to repair references to missing local fonts', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Project source references "fonts/chakra-petch.woff2" but that file wasn\'t created',
    ]).join('\n');

    expect(guidance).toContain('Missing local font');
    expect(guidance).toContain('system stack');
    expect(guidance).toContain('already exist');
  });

  it('adds the exact Three.js instance-color repair for color.toArray failures', () => {
    const guidance = buildRepairEvidenceGuidance([
      'Browser preview check failed: browser-runtime-error — color.toArray is not a function',
    ]).join('\n');

    expect(guidance).toContain('setColorAt(index, color)');
    expect(guidance).toContain('requires a `THREE.Color`');
  });

});

describe('repair source snapshots', () => {
  it('counts only per-attempt user source/config changes', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'repair-source-snapshot-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.mkdir(path.join(dir, '.phrase'), { recursive: true });
      await fs.mkdir(path.join(dir, '.codebase'), { recursive: true });
      await fs.mkdir(path.join(dir, '.cache'), { recursive: true });
      await fs.mkdir(path.join(dir, '.svelte-kit'), { recursive: true });
      await fs.mkdir(path.join(dir, 'node_modules', '.vite'), { recursive: true });
      await fs.mkdir(path.join(dir, 'coverage'), { recursive: true });
      await fs.mkdir(path.join(dir, 'dist'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'App.tsx'), 'export default function App() { return null; }\n');
      await fs.writeFile(path.join(dir, 'package.json'), '{"scripts":{}}\n');
      await fs.writeFile(path.join(dir, 'CONVERSATION.md'), 'before\n');
      await fs.writeFile(path.join(dir, '.phrase', 'tasks.json'), '{}\n');
      await fs.writeFile(path.join(dir, '.codebase', 'runtime.json'), '{}\n');
      await fs.writeFile(path.join(dir, '.cache', 'diagnostics.json'), '{}\n');
      await fs.writeFile(path.join(dir, '.svelte-kit', 'ambient.d.ts'), 'before\n');
      await fs.writeFile(path.join(dir, 'node_modules', '.vite', 'manifest.json'), '{}\n');
      await fs.writeFile(path.join(dir, 'coverage', 'coverage-final.json'), '{}\n');
      await fs.writeFile(path.join(dir, 'dist', 'index.html'), 'before\n');
      await fs.writeFile(path.join(dir, 'tsconfig.tsbuildinfo'), 'before\n');
      await fs.writeFile(path.join(dir, 'next-env.d.ts'), 'before\n');
      await fs.writeFile(path.join(dir, '.eslintcache'), 'before\n');

      const before = await snapshotRepairSource(dir);
      await fs.writeFile(path.join(dir, 'CONVERSATION.md'), 'after\n');
      await fs.writeFile(path.join(dir, '.phrase', 'tasks.json'), '{"updated":true}\n');
      await fs.writeFile(path.join(dir, '.codebase', 'runtime.json'), '{"updated":true}\n');
      await fs.writeFile(path.join(dir, '.cache', 'diagnostics.json'), '{"updated":true}\n');
      await fs.writeFile(path.join(dir, '.svelte-kit', 'ambient.d.ts'), 'after\n');
      await fs.writeFile(path.join(dir, 'node_modules', '.vite', 'manifest.json'), '{"updated":true}\n');
      await fs.writeFile(path.join(dir, 'coverage', 'coverage-final.json'), '{"updated":true}\n');
      await fs.writeFile(path.join(dir, 'dist', 'index.html'), 'after\n');
      await fs.writeFile(path.join(dir, 'tsconfig.tsbuildinfo'), 'after\n');
      await fs.writeFile(path.join(dir, 'next-env.d.ts'), 'after\n');
      await fs.writeFile(path.join(dir, '.eslintcache'), 'after\n');
      expect(diffRepairSourceSnapshots(before, await snapshotRepairSource(dir))).toEqual([]);

      await fs.writeFile(path.join(dir, 'src', 'App.tsx'), 'export default function App() { return <main />; }\n');
      await fs.writeFile(path.join(dir, 'vite.config.ts'), 'export default {}\n');
      expect(diffRepairSourceSnapshots(before, await snapshotRepairSource(dir))).toEqual([
        'src/App.tsx',
        'vite.config.ts',
      ]);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('buildRepairPrompt — testable seam', () => {
  it('preserves the existing built-frontend repair prompt structure', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [],
      warnings: ['dist/index.html references a missing chunk'],
      lastBuildError: 'vite build failed',
    });

    expect(prompt).toContain('The build just completed but validation found these issues:');
    expect(prompt).toContain('1. dist/index.html references a missing chunk');
    expect(prompt).toContain('vite build failed');
    expect(prompt).toContain('IMPORTANT REMINDERS:');
    expect(prompt).toContain('Vite-style frontend scaffold');
    expect(prompt).toContain('Never edit files in dist/');
    expect(prompt).toContain('must make at least one source edit');
    expect(prompt).toContain('text-only explanation');
  });

  it('uses Next.js-aware reminders for nextjs scaffolds without dist/index.html guidance', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      files: [{ path: 'app/page.tsx' }],
      warnings: ['Failed to load script: layout-deadbeef.js'],
      lastBuildError: '',
    });

    expect(prompt).toContain('Next.js App Router');
    expect(prompt).toContain('Failed to load script');
    expect(prompt).not.toContain('source index.html must reference source entry files');
  });

  it('routes Next.js Pages Router projects to pages/* reminders', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      files: [{ path: 'pages/index.tsx' }, { path: 'pages/_app.tsx' }],
      warnings: ['some warning'],
      lastBuildError: '',
    });

    expect(prompt).toContain('Next.js Pages Router');
    expect(prompt).toContain('pages/index.tsx');
    expect(prompt).not.toContain('Next.js App Router scaffold');
  });

  it('omits the build error context block when lastBuildError is empty', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [],
      warnings: ['some warning'],
      lastBuildError: '',
    });

    expect(prompt).not.toContain('The last `npm run build` output was');
  });

  it('numbers multiple warnings in the order received', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [],
      warnings: ['first warning', 'second warning', 'third warning'],
      lastBuildError: '',
    });

    expect(prompt).toMatch(/1\. first warning\s*\n\s*2\. second warning\s*\n\s*3\. third warning/);
  });


  it('batches every missing local module named by the scaffold check', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [{ path: 'src/App.tsx' }],
      warnings: [
        'ERROR missing-local-import src/App.tsx: Local import "@/features/auth/AcceptInvitePage" does not resolve to a project file.',
        'ERROR missing-local-import src/App.tsx: Local import "@/features/dashboard/DashboardPage" does not resolve to a project file.',
      ],
    });

    expect(prompt).toContain('Missing local modules');
    expect(prompt).toContain('reports all unresolved local imports in one pass');
    expect(prompt).toContain('first source-write turn');
    expect(prompt).toContain('one multi_edit or parallel write_file batch');
    expect(prompt).toContain('Do not plan, create tasks, or stop after the first module');
    expect(prompt).toContain('Make every listed local import resolve before stopping');
    expect(prompt).toContain('MISSING MODULES WRITE FIRST');
    expect(prompt).toContain('skip `npm run codebase:check` and unrelated reads');
    expect(prompt).toContain('at most one parallel read of the importer and its existing store/types');
    expect(prompt).toContain('create every named module in one parallel `write_file` batch');
    expect(prompt).toContain('do not add placeholders merely to satisfy imports');
    expect(prompt).not.toContain('DIAGNOSTIC FIRST');
    expect(prompt).not.toContain('**FIRST**, run `npm run codebase:check`');
  });

  it('keeps missing-module repair source-first for the Vite load-fallback form', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [{ path: 'src/App.tsx' }],
      warnings: [
        'Could not load /project/src/screens/AuthScreen (imported by src/App.tsx): ENOENT',
      ],
    });

    expect(prompt).toContain('MISSING MODULES WRITE FIRST');
    expect(prompt).toContain('create every named module');
    expect(prompt).not.toContain('DIAGNOSTIC FIRST');
    expect(prompt).not.toContain('**FIRST**, run `npm run codebase:check`');
  });

  it('makes a missing Next redirect destination the first repair write', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'nextjs', scaffoldId: 'scaffold-next' },
      files: [{ path: 'app/page.tsx' }],
      warnings: [
        'ERROR missing-next-redirect-target app/page.tsx: Literal redirect target "/dashboard" does not resolve to an App Router page.',
      ],
    });

    expect(prompt).toContain('Missing Next redirect destination');
    expect(prompt).toContain('first source-write turn');
    expect(prompt).toContain('route groups do not alter URLs');
    expect(prompt).toContain('Do not plan, create tasks');
  });

  it('omits the targeted-QA section when no warning matches a guidance pattern', () => {
    const prompt = buildRepairPrompt({
      session: { projectType: 'built-frontend', scaffoldId: 'scaffold-react' },
      files: [],
      warnings: ['plain build failure with no special evidence'],
      lastBuildError: '',
    });

    expect(prompt).not.toContain('TARGETED QA GUIDANCE:');
  });

  it('falls back to generic reminders when neither projectType nor scaffoldId is recognised', () => {
    const prompt = buildRepairPrompt({
      session: {},
      files: [],
      warnings: ['some warning'],
      lastBuildError: '',
    });

    expect(prompt).toContain('IMPORTANT REMINDERS:');
    expect(prompt).toContain('Fix source files, not generated outputs.');
  });
});

describe('preserveQaFailedCandidate', () => {
  it('preserves QA-failed candidates outside git, node_modules, and recursive snapshots', async () => {
    const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'qa-candidate-'));
    try {
      await fs.mkdir(path.join(tempDir, 'src'), { recursive: true });
      await fs.mkdir(path.join(tempDir, 'dist'), { recursive: true });
      await fs.mkdir(path.join(tempDir, '.next', 'cache'), { recursive: true });
      await fs.mkdir(path.join(tempDir, 'node_modules', 'big'), { recursive: true });
      await fs.mkdir(path.join(tempDir, '.git'), { recursive: true });
      await fs.mkdir(path.join(tempDir, '.codebase', 'failed-candidates', 'old'), { recursive: true });
      await fs.writeFile(path.join(tempDir, 'src', 'App.tsx'), 'export default function App() { return <h1>Near miss</h1>; }\n');
      await fs.writeFile(path.join(tempDir, 'dist', 'index.html'), '<div>Near miss</div>\n');
      await fs.writeFile(path.join(tempDir, '.next', 'cache', 'webpack.bin'), 'generated\n');
      await fs.writeFile(path.join(tempDir, 'node_modules', 'big', 'ignored.js'), 'ignored\n');
      await fs.writeFile(path.join(tempDir, '.git', 'config'), 'ignored\n');
      await fs.writeFile(path.join(tempDir, '.codebase', 'failed-candidates', 'old', 'ignored.txt'), 'ignored\n');

      const snapshotDir = await preserveQaFailedCandidate({
        session: {
          sessionId: 's1',
          projectId: 'p1',
          projectDir: tempDir,
          projectType: 'built-frontend',
          scaffoldId: 'scaffold-react',
          model: 'zai-glm-4.7',
        },
        repairAttempt: 2,
        warnings: ['Browser preview check failed: browser-contrast-error'],
      });

      expect(snapshotDir).toBeTruthy();
      expect(path.relative(tempDir, snapshotDir!)).toMatch(/^\.git\/codebase-failed-candidates\//);
      const metadata = JSON.parse(await fs.readFile(path.join(snapshotDir!, 'metadata.json'), 'utf-8'));
      expect(metadata.reason).toBe('browser-contrast-error');
      await expect(fs.readFile(path.join(snapshotDir!, 'files', 'src', 'App.tsx'), 'utf-8')).resolves.toContain('Near miss');
      // dist/ is generated output — no diagnostic value, excluded since the retention cap landed.
      await expect(fs.access(path.join(snapshotDir!, 'files', 'dist'))).rejects.toThrow();
      await expect(fs.access(path.join(snapshotDir!, 'files', '.next'))).rejects.toThrow();
      await expect(fs.access(path.join(snapshotDir!, 'files', 'node_modules'))).rejects.toThrow();
      await expect(fs.access(path.join(snapshotDir!, 'files', '.git'))).rejects.toThrow();
      await expect(fs.access(path.join(snapshotDir!, 'files', '.codebase', 'failed-candidates', 'old'))).rejects.toThrow();
    } finally {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — preview pathname hydration', () => {
  const warning = 'Browser preview check failed: browser-runtime-error — A tree hydrated but some attributes did not match';

  it('normalizes usePathname before rendered route comparisons', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-pathname-'));
    try {
      await fs.mkdir(path.join(dir, 'components'), { recursive: true });
      const file = path.join(dir, 'components', 'AppShell.tsx');
      await fs.writeFile(file, [
        '"use client";',
        'import { usePathname } from "next/navigation";',
        'export function AppShell() {',
        '  const pathname = usePathname();',
        '  return <a aria-current={pathname === "/dashboard" ? "page" : undefined}>Dashboard</a>;',
        '}',
      ].join('\n'));

      const first = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(first).toMatchObject({ applied: true, file: path.join('components', 'AppShell.tsx') });
      const repaired = await fs.readFile(file, 'utf-8');
      expect(repaired).toContain('(usePathname().replace(/^\\/preview\\/[^/]+/, "") || "/")');

      const second = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(second.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('does not rewrite pathname calls for non-Next projects', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-pathname-react-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const file = path.join(dir, 'src', 'App.tsx');
      await fs.writeFile(file, 'const pathname = usePathname();\n');
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-react', projectType: 'built-frontend' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(result.applied).toBe(false);
      await expect(fs.readFile(file, 'utf-8')).resolves.toBe('const pathname = usePathname();\n');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('leaves text hydration mismatches for the model to diagnose', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-pathname-text-'));
    try {
      await fs.mkdir(path.join(dir, 'components'), { recursive: true });
      await fs.writeFile(path.join(dir, 'components', 'Theme.tsx'), 'const pathname = usePathname();\n');
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: ['Browser preview check failed: browser-runtime-error — Hydration failed because the server rendered text did not match'],
      });
      expect(result.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('makes local calendar getters UTC after a proven text hydration mismatch', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-date-hydration-'));
    try {
      await fs.mkdir(path.join(dir, 'lib'), { recursive: true });
      const file = path.join(dir, 'lib', 'data.ts');
      await fs.writeFile(file, [
        'const date = new Date("2026-03-01T00:00:00.000Z");',
        'export const label = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;',
      ].join('\n'));

      const first = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: ['Browser preview check failed: browser-runtime-error — Hydration failed because the server rendered text did not match'],
      });
      expect(first).toMatchObject({ applied: true, file: path.join('lib', 'data.ts') });
      await expect(fs.readFile(file, 'utf-8')).resolves.toContain(
        '`${date.getUTCFullYear()}-${date.getUTCMonth() + 1}-${date.getUTCDate()}`',
      );

      const second = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: ['Browser preview check failed: browser-runtime-error — Hydration failed because the server rendered text did not match'],
      });
      expect(second.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('collapses simple multi-part React title children after a proven text mismatch', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-title-hydration-'));
    try {
      await fs.mkdir(path.join(dir, 'components'), { recursive: true });
      const file = path.join(dir, 'components', 'MiniHealthChart.tsx');
      await fs.writeFile(file, [
        'export function Chart({ p }: { p: { date: string; avg: number } }) {',
        '  return <svg><title>{p.date}: {p.avg}</title></svg>;',
        '}',
      ].join('\n'));
      const warning = "Browser preview check failed: browser-runtime-error — Hydration failed because the server rendered HTML didn't match the client";

      const first = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(first).toMatchObject({ applied: true, file: path.join('components', 'MiniHealthChart.tsx') });
      await expect(fs.readFile(file, 'utf-8')).resolves.toContain(
        '<title>{`${p.date}: ${p.avg}`}</title>',
      );

      const second = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(second.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('leaves complex or single-expression title children unchanged', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'preview-title-near-miss-'));
    try {
      await fs.mkdir(path.join(dir, 'components'), { recursive: true });
      const file = path.join(dir, 'components', 'Titles.tsx');
      const source = [
        'const fake = { getDate: () => 7 };',
        '// fake.getDate() and <title>{p.date}: {p.avg}</title> are documentation only.',
        'export function Titles({ p }: { p: { date: string; avg: number } }) {',
        '  return <><title>{formatDate(p.date)}: {p.avg}</title><title>{p.date}</title><p>{fake.getDate()}</p></>;',
        '}',
      ].join('\n');
      await fs.writeFile(file, source);
      const warning = "Browser preview check failed: browser-runtime-error — Hydration failed because the server rendered HTML didn't match the client";
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(result.applied).toBe(false);
      await expect(fs.readFile(file, 'utf-8')).resolves.toBe(source);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — Next static-export prerender crash', () => {
  const CRASH = [
    ' ✓ Compiled successfully',
    '   Generating static pages (0/13)',
    'Error occurred prerendering page "/_not-found". Read more: https://nextjs.org/docs/messages/prerender-error',
    'Export encountered an error on /_not-found/page: /_not-found, exiting the build.',
  ].join('\n');

  async function scaffoldLayout(rel = 'app/layout.tsx') {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'det-repair-'));
    await fs.mkdir(path.join(dir, path.dirname(rel)), { recursive: true });
    await fs.writeFile(
      path.join(dir, rel),
      'import "./globals.css"\nexport default function RootLayout({ children }: any) {\n  return <html><body>{children}</body></html>\n}\n',
    );
    return dir;
  }

  it('applies force-dynamic to the root layout on a prerender-export crash', async () => {
    const dir = await scaffoldLayout();
    const res = await tryDeterministicBuildRepair({ session: { lastBuildError: CRASH }, projectDir: dir, warnings: [] });
    expect(res.applied).toBe(true);
    expect(res.file).toBe('app/layout.tsx');
    const out = await fs.readFile(path.join(dir, 'app/layout.tsx'), 'utf-8');
    expect(out).toMatch(/export const dynamic = "force-dynamic"/);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is idempotent — does not re-apply when already forced dynamic', async () => {
    const dir = await scaffoldLayout();
    await tryDeterministicBuildRepair({ session: { lastBuildError: CRASH }, projectDir: dir });
    const second = await tryDeterministicBuildRepair({ session: { lastBuildError: CRASH }, projectDir: dir });
    expect(second.applied).toBe(false);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('does not trigger on unrelated build errors', async () => {
    const dir = await scaffoldLayout();
    const res = await tryDeterministicBuildRepair({
      session: { lastBuildError: 'app/page.tsx(57,16): error TS2532: Object is possibly undefined.' },
      projectDir: dir,
      warnings: [],
    });
    expect(res.applied).toBe(false);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('leaves actionable SSR and Suspense errors for the model repair turn', async () => {
    const dir = await scaffoldLayout();
    const actionable = [
      CRASH,
      'ReferenceError: location is not defined',
      'useSearchParams() should be wrapped in a suspense boundary at page "/orders".',
    ].join('\n');

    const res = await tryDeterministicBuildRepair({
      session: { lastBuildError: actionable },
      projectDir: dir,
      warnings: [],
    });

    expect(res.applied).toBe(false);
    expect(await fs.readFile(path.join(dir, 'app/layout.tsx'), 'utf-8'))
      .not.toContain('force-dynamic');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('finds the layout in a monorepo (apps/www/app/layout.tsx)', async () => {
    const dir = await scaffoldLayout('apps/www/app/layout.tsx');
    const res = await tryDeterministicBuildRepair({ session: {}, projectDir: dir, warnings: [`npm run build failed: ${CRASH}`] });
    expect(res.applied).toBe(true);
    expect(res.file).toBe(path.join('apps', 'www', 'app', 'layout.tsx'));
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('tryDeterministicBuildRepair — null-access crashes go to the model', () => {
  it('no longer inserts optional chaining from a runtime frame', async () => {
    // The deleted line-window editor could optional-chain an assignment
    // target (`state?.value = 0` — a SyntaxError) and edited whichever line
    // a possibly stale frame pointed at. Runtime crashes carry a stack
    // trace; the model repairs them at the real site.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'det-null-'));
    try {
      await fs.writeFile(path.join(dir, 'app.js'), 'state.value = 0;\nrender(state.value);\n');
      const res = await tryDeterministicBuildRepair({
        session: {},
        projectDir: dir,
        warnings: [
          "Browser preview check failed: browser-runtime-error — Cannot read properties of null (reading 'value') at http://localhost:3001/preview/p/app.js:2:14",
        ],
      });
      expect(res.applied).toBe(false);
      await expect(fs.readFile(path.join(dir, 'app.js'), 'utf-8')).resolves.toBe('state.value = 0;\nrender(state.value);\n');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — unsupported KAPLAY Circle areas', () => {
  it('repairs the exact zero-size Mario KAPLAY fit config and fails closed on near misses', async () => {
    const source = [
      'const k = window.kaplay({',
      '  width: 320,',
      '  height: 180,',
      "  scale: 'fit',",
      '  background: [92, 148, 252],',
      '});',
    ].join('\n');
    const repaired = replaceInvalidKaplayFitScale(source);
    expect(repaired).toContain('letterbox: true');
    expect(repaired).not.toContain("scale: 'fit'");
    expect(replaceInvalidKaplayFitScale(repaired)).toBe(repaired);

    expect(replaceInvalidKaplayFitScale("window.kaplay({ scale: 'fit' });"))
      .toBe("window.kaplay({ scale: 'fit' });");
    expect(replaceInvalidKaplayFitScale("window.kaplay({ width: 320, height: 180, scale: 'fit', letterbox: false });"))
      .toBe("window.kaplay({ width: 320, height: 180, scale: 'fit', letterbox: false });");
    expect(replaceInvalidKaplayFitScale('window.kaplay({ width: 320, height: 180, scale: 2 });'))
      .toBe('window.kaplay({ width: 320, height: 180, scale: 2 });');
    expect(replaceInvalidKaplayFitScale("window.kaboom({ width: 320, height: 180, scale: 'fit' });"))
      .toBe('window.kaboom({ width: 320, height: 180, letterbox: true });');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-fit-scale-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'game.js'), source);
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-game' },
        projectDir: dir,
        warnings: ['invalid-kaplay-config-scale: scale must be numeric'],
      });
      expect(result).toMatchObject({ applied: true, file: 'src/game.js' });
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8'))
        .resolves.toContain('letterbox: true');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('removes obsolete k.solid() only from proven area/body component arrays', async () => {
    const source = [
      'const floor = k.add([',
      '  k.rect(320, 24),',
      '  k.area(),',
      '  k.body({ isStatic: true }),',
      '  k.solid(),',
      ']);',
      'const player = k.add([k.rect(16, 24), k.area(), k.body(), k.solid()]);',
    ].join('\n');
    const repaired = removeUnsupportedKaplaySolidComponents(source);
    expect(repaired).not.toContain('k.solid()');
    expect(repaired).toContain('k.body({ isStatic: true })');
    expect(repaired).toContain('k.body()');
    expect(removeUnsupportedKaplaySolidComponents(repaired)).toBe(repaired);

    const nearMisses = [
      'k.solid();',
      'k.add([k.rect(20, 20), k.area(), k.solid()]);',
      'k.add([k.rect(20, 20), k.body(), k.solid()]);',
      'k.add([k.rect(20, 20), k.area(), k.body(), k.solid({ sticky: true })]);',
      'k.add([k.rect(20, 20), k.area(), k.body(), k.solid(), k.solid()]);',
    ];
    for (const nearMiss of nearMisses) {
      expect(removeUnsupportedKaplaySolidComponents(nearMiss)).toBe(nearMiss);
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-solid-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'game.js'), source);
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-game' },
        projectDir: dir,
        warnings: ['browser-runtime-error — TypeError: k.solid is not a function'],
      });
      expect(result).toMatchObject({ applied: true, file: 'src/game.js' });
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8'))
        .resolves.not.toContain('k.solid()');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('replaces exact KAPLAY drawRect size options across source files and fails closed on near misses', async () => {
    const source = [
      'k.drawRect({ pos: k.vec2(0, 4), size: k.vec2(12, 8), color: RED });',
      'k.drawRect({ pos: k.vec2(2, 0), size: k.vec2(width - 2, powered ? 7 : 4) });',
    ].join('\n');
    const repaired = replaceUnsupportedKaplayDrawRectSizeOptions(source);
    expect(repaired).toMatch(/width:\s*12,\s*height:\s*8/);
    expect(repaired).toMatch(/width:\s*width - 2\s*,\s*height:\s*powered \? 7 : 4/);
    expect(repaired).not.toContain('size: k.vec2');
    expect(replaceUnsupportedKaplayDrawRectSizeOptions(repaired)).toBe(repaired);

    const nearMisses = [
      'k.drawRect({ pos: k.vec2(0, 0), size: dimensions });',
      'k.drawRect({ width: 12, height: 8, size: k.vec2(12, 8) });',
      'k.drawRect({ size: vec2(12, 8) });',
      '// k.drawRect({ size: k.vec2(12, 8) });',
      "const example = 'k.drawRect({ size: k.vec2(12, 8) })';",
      'k.drawRect({ size: k.vec2(12) });',
    ];
    for (const nearMiss of nearMisses) {
      expect(replaceUnsupportedKaplayDrawRectSizeOptions(nearMiss)).toBe(nearMiss);
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-draw-rect-size-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'game.js'), source);
      await fs.writeFile(
        path.join(dir, 'src', 'enemy.js'),
        'k.drawRect({ pos: k.vec2(0, 0), size: k.vec2(enemy.width, enemy.height) });',
      );
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-game' },
        projectDir: dir,
        warnings: ['invalid-kaplay-draw-rect-size: drawRect requires width and height'],
      });
      expect(result).toMatchObject({ applied: true });
      expect(result?.file).toContain('src/game.js');
      expect(result?.file).toContain('src/enemy.js');
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8'))
        .resolves.not.toContain('size: k.vec2');
      await expect(fs.readFile(path.join(dir, 'src', 'enemy.js'), 'utf-8'))
        .resolves.not.toContain('size: k.vec2');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('converts unsupported drawCurve option objects without touching callback curves', () => {
    const source = [
      'k.drawCurve({ pt: k.vec2(x, y), end: k.vec2(x + 5, y), control: k.vec2(x + 2, y - 3), color: WHITE, width: 1.5 });',
      'k.drawCurve((t) => k.vec2(t * 10, t * 5), { color: WHITE });',
    ].join('\n');
    const repaired = replaceUnsupportedKaplayCurveObjects(source);
    expect(repaired).toContain(
      'k.drawLine({ p1: k.vec2(x, y), p2: k.vec2(x + 5, y), color: WHITE, width: 1.5 });',
    );
    expect(repaired).toContain(
      'k.drawCurve((t) => k.vec2(t * 10, t * 5), { color: WHITE });',
    );
    expect(replaceUnsupportedKaplayCurveObjects(repaired)).toBe(repaired);
  });

  it('removes only a custom radius duplicated by k.rect()', async () => {
    const source = [
      'const tower = k.add([',
      '  k.rect(150, 68, { radius: 8 }),',
      '  k.pos(40, 80),',
      '  { outline: 2, radius: 8, draw() { drawOutline(this.outline); } },',
      ']);',
    ].join('\n');
    const repaired = removeDuplicateKaplayComponentRadius(source);
    expect(repaired).toContain('k.rect(150, 68, { radius: 8 })');
    expect(repaired).toContain('{ outline: 2, draw() { drawOutline(this.outline); } }');
    expect(repaired).not.toContain('{ outline: 2, radius: 8');
    expect(removeDuplicateKaplayComponentRadius(repaired)).toBe(repaired);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-radius-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.writeFile(path.join(dir, 'src', 'game.js'), source);
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-game' },
        projectDir: dir,
        warnings: ['browser-runtime-error — Error: Duplicate component property: "radius"'],
      });
      expect(result).toMatchObject({ applied: true, file: 'src/game.js' });
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8'))
        .resolves.toContain('{ outline: 2, draw() { drawOutline(this.outline); } }');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('removes only a custom radius duplicated by k.circle()', () => {
    const source = [
      'const rangeRing = k.add([',
      '  k.circle(range),',
      '  k.pos(x, y),',
      '  { outline: { width: 1.5, color }, radius: range, draw() { pulse(); } },',
      ']);',
    ].join('\n');
    const repaired = removeDuplicateKaplayComponentRadius(source);
    expect(repaired).toContain('k.circle(range)');
    expect(repaired).toContain('{ outline: { width: 1.5, color }, draw() { pulse(); } }');
    expect(repaired).not.toContain('radius: range');
    expect(removeDuplicateKaplayComponentRadius(repaired)).toBe(repaired);
  });

  it('fails closed for ambiguous custom radius components', () => {
    const multipleObjects = [
      'k.add([',
      '  k.circle(20),',
      '  { radius: 20, outline: 1 },',
      '  { radius: 10, draw() {} },',
      ']);',
    ].join('\n');
    const duplicateKeys = 'k.add([k.circle(20), { radius: 20, radius: 10, outline: 1 }]);';
    expect(removeDuplicateKaplayComponentRadius(multipleObjects)).toBe(multipleObjects);
    expect(removeDuplicateKaplayComponentRadius(duplicateKeys)).toBe(duplicateKeys);
  });

  it('leaves unrelated radius keys and incomplete arrays unchanged', () => {
    const noRectRadius = 'k.add([k.rect(20, 20), { radius: 4, outline: 1 }]);';
    const nestedRadius = 'k.add([k.rect(20, 20, { radius: 4 }), { style: { radius: 2 }, outline: 1 }]);';
    const incomplete = 'k.add([k.rect(20, 20, { radius: 4 }), { radius: 2 }';
    const circleWithoutCustomRadius = 'k.add([k.circle(20), { outline: 1 }]);';
    const rectWithNestedOptionRadius = 'k.add([k.rect(20, 20, { style: { radius: 4 } }), { radius: 4 }]);';
    expect(removeDuplicateKaplayComponentRadius(noRectRadius)).toBe(noRectRadius);
    expect(removeDuplicateKaplayComponentRadius(nestedRadius)).toBe(nestedRadius);
    expect(removeDuplicateKaplayComponentRadius(circleWithoutCustomRadius)).toBe(circleWithoutCustomRadius);
    expect(removeDuplicateKaplayComponentRadius(rectWithNestedOptionRadius)).toBe(rectWithNestedOptionRadius);
    expect(removeDuplicateKaplayComponentRadius(incomplete)).toBe(incomplete);
  });

  it('converts numeric rgba draw colors without touching CSS strings or vendor files', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-rgba-'));
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    await fs.mkdir(path.join(dir, 'vendor'), { recursive: true });
    const file = path.join(dir, 'src', 'game.js');
    await fs.writeFile(file, [
      'k.drawRect({ color: k.rgba(255, 255, 255, 0.03), width: 2 });',
      'const css = "rgba(255,255,255,.2)";',
    ].join('\n'));
    await fs.writeFile(
      path.join(dir, 'vendor', 'kaplay.js'),
      'k.drawRect({ color: k.rgba(0, 0, 0, 0.5) });\n',
    );

    const result = await tryDeterministicBuildRepair({
      session: { scaffoldId: 'scaffold-game' },
      projectDir: dir,
      warnings: ['browser-runtime-error — TypeError: k.rgba is not a function'],
    });

    expect(result.applied).toBe(true);
    const repaired = await fs.readFile(file, 'utf-8');
    expect(repaired).toContain('color: k.rgb(255, 255, 255), opacity: 0.03');
    expect(repaired).toContain('"rgba(255,255,255,.2)"');
    await expect(fs.readFile(path.join(dir, 'vendor', 'kaplay.js'), 'utf-8'))
      .resolves.toContain('k.rgba');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('replaces custom Circle collision areas while preserving ordinary areas', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-area-'));
    await fs.mkdir(path.join(dir, 'src'), { recursive: true });
    const file = path.join(dir, 'src', 'game.js');
    await fs.writeFile(file, [
      'const player = k.add([',
      '  k.polygon(points),',
      '  k.area({ shape: new k.Circle(k.vec2(0), PLAYER_SIZE * 0.7) }),',
      ']);',
      'const wall = k.add([k.rect(20, 20), k.area()]);',
    ].join('\n'));

    const result = await tryDeterministicBuildRepair({
      session: { scaffoldId: 'scaffold-game' },
      projectDir: dir,
      warnings: ['browser-runtime-error — Error: Only support polygon and rect shapes for now'],
    });

    expect(result.applied).toBe(true);
    const repaired = await fs.readFile(file, 'utf-8');
    expect(repaired).not.toContain('new k.Circle');
    expect(repaired.match(/k\.area\(\)/g)).toHaveLength(2);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('does not rewrite custom areas for unrelated failures', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-area-other-'));
    await fs.writeFile(
      path.join(dir, 'game.js'),
      'k.area({ shape: new k.Circle(k.vec2(0), 8) });\n',
    );
    const result = await tryDeterministicBuildRepair({
      session: { scaffoldId: 'scaffold-game' },
      projectDir: dir,
      warnings: ['some unrelated browser error'],
    });
    expect(result.applied).toBe(false);
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('tryDeterministicBuildRepair — KAPLAY object click geometry', () => {
  it('adds area to the named object and is idempotent', async () => {
    const source = [
      'const pauseOverlay = k.add([',
      '  k.rect(k.width(), k.height()),',
      '  k.pos(0, 0),',
      ']);',
      'pauseOverlay.onClick(() => togglePause());',
    ].join('\n');
    const repaired = addKaplayAreaForMissingOnClick(source, 'pauseOverlay');
    expect(repaired).toContain('k.area()');
    expect(addKaplayAreaForMissingOnClick(repaired, 'pauseOverlay')).toBe(repaired);
  });

  it('uses the runtime line to repair the nearest same-named declaration only', () => {
    const source = [
      'function makeDecoration() {',
      '  const bg = k.add([k.rect(100, 20), k.pos(0, 0)]);',
      '}',
      'function makeButton() {',
      '  const bg = k.add([k.rect(100, 20), k.pos(0, 0)]);',
      '  bg.onClick(() => {});',
      '}',
    ].join('\n');
    const repaired = addKaplayAreaForMissingOnClick(source, 'bg', 6);
    expect(repaired.match(/k\.area\(\)/g)).toHaveLength(1);
    expect(repaired.indexOf('k.area()')).toBeGreaterThan(repaired.indexOf('function makeButton'));
    expect(addKaplayAreaForMissingOnClick(repaired, 'bg', 7)).toBe(repaired);
  });

  it('repairs every clickable object in one pass', () => {
    const source = [
      'function makeButton() {',
      '  const bg = k.add([k.rect(100, 20), k.pos(0, 0)]);',
      '  bg.onClick(() => {});',
      '}',
      'const waveBtnBg = k.add([k.rect(100, 20), k.pos(0, 0)]);',
      'waveBtnBg.onClick(() => {});',
    ].join('\n');
    const repaired = addKaplayAreasForOnClickHandlers(source);
    expect(repaired.match(/k\.area\(\)/g)).toHaveLength(2);
    expect(addKaplayAreasForOnClickHandlers(repaired)).toBe(repaired);
  });

  it('repairs the runtime error through the deterministic repair gate', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-onclick-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      await fs.writeFile(
        path.join(dir, 'src', 'game.js'),
        'const pauseOverlay = k.add([k.rect(100, 100), k.pos(0, 0)]);\npauseOverlay.onClick(() => {});\n',
      );
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-game', projectType: 'static' },
        projectDir: dir,
        warnings: [
          'TypeError: pauseOverlay.onClick is not a function\n'
            + '    at game (http://127.0.0.1:3001/preview/abc/src/game.js:2:14)',
        ],
      });
      expect(result).toMatchObject({ applied: true, file: path.join('src', 'game.js') });
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8'))
        .resolves.toContain('k.area()');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — TDZ crashes go to the model', () => {
  it('no longer relocates declarations from a runtime frame', async () => {
    // The deleted editor moved a declaration into whatever block the use
    // site was in, breaking every other reference to it — and the frame it
    // trusted could be stale across repair iterations.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'det-tdz-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const source = 'use(MAX);\nconst MAX = 5;\n';
      await fs.writeFile(path.join(dir, 'src', 'game.js'), source);
      const res = await tryDeterministicBuildRepair({
        session: {},
        projectDir: dir,
        warnings: [
          "Browser preview check failed: browser-runtime-error — Cannot access 'MAX' before initialization at http://localhost:3001/preview/p/src/game.js:1:5",
        ],
      });
      expect(res.applied).toBe(false);
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8')).resolves.toBe(source);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — k.draw crashes go to the model', () => {
  it('no longer converts k.draw() calls into object literals', async () => {
    // The deleted converter rewrote any k.draw(() => ...) into { draw() {} }
    // with no context check — inside an onDraw callback that produced a hard
    // SyntaxError. The crash carries an exact TypeError; the model fixes it.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'kaplay-draw-'));
    try {
      await fs.mkdir(path.join(dir, 'src'), { recursive: true });
      const source = 'k.onDraw(() => { k.draw(() => drawHud()); });\n';
      await fs.writeFile(path.join(dir, 'src', 'game.js'), source);
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-game' },
        projectDir: dir,
        warnings: ['TypeError: k.draw is not a function'],
      });
      expect(result.applied).toBe(false);
      await expect(fs.readFile(path.join(dir, 'src', 'game.js'), 'utf-8')).resolves.toBe(source);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — Next error boundary', () => {
  it('adds use client to an error boundary exactly once', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'next-error-client-'));
    try {
      await fs.mkdir(path.join(dir, 'app'), { recursive: true });
      const file = path.join(dir, 'app', 'error.tsx');
      await fs.writeFile(file, 'export default function Error({ reset }) { return <button onClick={reset}>Retry</button> }\\n');
      const warning = './app/error.tsx must be a Client Component. Add the "use client" directive';
      const first = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(first).toMatchObject({ applied: true, file: path.join('app', 'error.tsx') });
      const repaired = await fs.readFile(file, 'utf-8');
      expect(repaired.startsWith('"use client";')).toBe(true);
      const second = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(second.applied).toBe(false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — untouched Vanilla starter goes to the model', () => {
  it('no longer overwrites home.js with a guessed candidate page', async () => {
    // The deleted repair matched one specific app shape and destroyed the
    // contents of home.js. The starter-replaced gate plus a model repair
    // handles this with the requested experience in context.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vanilla-root-'));
    try {
      await fs.mkdir(path.join(dir, 'src', 'pages'), { recursive: true });
      const home = "export default () => storage.get('starter.items', []) && 'Overview';\n";
      await fs.writeFile(path.join(dir, 'src', 'pages', 'home.js'), home);
      await fs.writeFile(path.join(dir, 'src', 'pages', 'tracker.js'), `export default () => "app";\n${'// pad\n'.repeat(200)}`);
      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-vanilla' },
        projectDir: dir,
        warnings: ['The default vanilla starter is still the root page.'],
      });
      expect(result.applied).toBe(false);
      await expect(fs.readFile(path.join(dir, 'src', 'pages', 'home.js'), 'utf-8')).resolves.toBe(home);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — prefer-const lint errors go to the model', () => {
  it('no longer rewrites let declarations by name across the project', async () => {
    // The deleted transform extracted a variable NAME from the lint message
    // and rewrote `let NAME` in every file — turning a loop counter that
    // happened to share the name into `const i = 0` and a guaranteed
    // runtime crash. Lint failures carry compiler evidence; the model fixes
    // them at the reported location.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prefer-const-'));
    try {
      await fs.mkdir(path.join(dir, 'lib'), { recursive: true });
      const file = path.join(dir, 'lib', 'billing.ts');
      const source = 'let SUBSCRIPTION = { active: true };\nfor (let SUBSCRIPTION = 0; SUBSCRIPTION < 3; SUBSCRIPTION++) {}\n';
      await fs.writeFile(file, source);
      const warning = "./lib/billing.ts\n1:5 Error: 'SUBSCRIPTION' is never reassigned. Use 'const' instead. prefer-const";

      const result = await tryDeterministicBuildRepair({
        session: { scaffoldId: 'scaffold-next', projectType: 'nextjs' },
        projectDir: dir,
        warnings: [warning],
      });
      expect(result.applied).toBe(false);
      await expect(fs.readFile(file, 'utf-8')).resolves.toBe(source);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

describe('tryDeterministicBuildRepair — nuked Tailwind PostCSS config', () => {
  const ERR = 'Error: Your custom PostCSS configuration must export a `plugins` key.';

  it('restores the plugins key when the model emptied postcss.config.js', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pcss-'));
    await fs.writeFile(path.join(dir, 'postcss.config.js'), 'module.exports = {};\n');
    const res = await tryDeterministicBuildRepair({ session: { scaffoldId: 'scaffold-next', lastBuildError: ERR }, projectDir: dir });
    expect(res.applied).toBe(true);
    const out = await fs.readFile(path.join(dir, 'postcss.config.js'), 'utf-8');
    expect(out).toMatch(/@tailwindcss\/postcss/);
    expect(out).toMatch(/plugins\s*:/);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('leaves a config that already has a plugins key untouched', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pcss-ok-'));
    const good = 'module.exports = { plugins: { tailwindcss: {} } }\n';
    await fs.writeFile(path.join(dir, 'postcss.config.js'), good);
    const res = await tryDeterministicBuildRepair({ session: { scaffoldId: 'scaffold-next', lastBuildError: ERR }, projectDir: dir });
    expect(res.applied).toBe(false);
    expect(await fs.readFile(path.join(dir, 'postcss.config.js'), 'utf-8')).toBe(good);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('does not inject Tailwind into projects off the Tailwind scaffolds', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pcss-other-'));
    const bad = 'module.exports = {}\n';
    await fs.writeFile(path.join(dir, 'postcss.config.js'), bad);
    const res = await tryDeterministicBuildRepair({ session: { scaffoldId: 'scaffold-react', lastBuildError: ERR }, projectDir: dir });
    expect(res.applied).toBe(false);
    expect(await fs.readFile(path.join(dir, 'postcss.config.js'), 'utf-8')).toBe(bad);
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('deterministic repair crash containment (audit P0.5)', () => {
  // The KAPLAY rgba fixer writes the repaired file without guarding the
  // write, so a read-only file surfaces the EACCES the containment must absorb.
  const kaplayArtifact = 'k.drawRect({ color: k.rgba(255, 255, 255, 0.03), width: 2 });\n';
  const kaplaySession = {
    scaffoldId: 'scaffold-game',
    lastBuildError: 'browser-runtime-error — TypeError: k.rgba is not a function',
  };

  it('degrades a crashed repair write to "not applied" instead of aborting the build', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'det-crash-'));
    const file = path.join(dir, 'src', 'game.js');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, kaplayArtifact);
    await fs.chmod(file, 0o444); // write must fail with EACCES

    // Without containment this rejection escaped validateAndRepair as an
    // exception — no rollback ran and the caller saw a crashed build
    // instead of a failed QA verdict.
    const result = await tryDeterministicBuildRepairSafely({
      session: kaplaySession,
      projectDir: dir,
      warnings: [],
    });
    expect(result.applied).toBe(false);
    expect(String(result.error || '')).toMatch(/EACCES|permission/i);

    await fs.chmod(file, 0o644);
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('passes successful repairs through unchanged', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'det-ok-'));
    const file = path.join(dir, 'src', 'game.js');
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, kaplayArtifact);

    const result = await tryDeterministicBuildRepairSafely({
      session: kaplaySession,
      projectDir: dir,
      warnings: [],
    });
    expect(result.applied).toBe(true);
    expect(await fs.readFile(file, 'utf-8')).toContain('color: k.rgb(255, 255, 255), opacity: 0.03');
    await fs.rm(dir, { recursive: true, force: true });
  });
});

describe('best-candidate rollback for initial builds (audit P0.3)', () => {
  it('tracks the candidate with the fewest validation warnings', () => {
    let best = recordInitialCandidate(null, { hash: 'aaa', warningCount: 4 });
    expect(best).toEqual({ hash: 'aaa', warningCount: 4 });
    // A worse repair pass does not displace the best candidate.
    best = recordInitialCandidate(best, { hash: 'bbb', warningCount: 7 });
    expect(best.hash).toBe('aaa');
    // A strictly better pass does.
    best = recordInitialCandidate(best, { hash: 'ccc', warningCount: 1 });
    expect(best.hash).toBe('ccc');
    // Ties keep the earlier candidate (fewer platform mutations).
    best = recordInitialCandidate(best, { hash: 'ddd', warningCount: 1 });
    expect(best.hash).toBe('ccc');
    // A missing hash (git unavailable) never corrupts the record.
    expect(recordInitialCandidate(best, { hash: null, warningCount: 0 }).hash).toBe('ccc');
  });

  it('targets a reset only when the exhausted tree is not the best candidate', () => {
    expect(initialRollbackTarget({ hash: 'aaa', warningCount: 1 }, 'bbb')).toBe('aaa');
    expect(initialRollbackTarget({ hash: 'aaa', warningCount: 1 }, 'aaa')).toBeNull();
    expect(initialRollbackTarget(null, 'bbb')).toBeNull();
    expect(initialRollbackTarget({ hash: 'aaa', warningCount: 1 }, null)).toBeNull();
  });
});

describe('stale build error gate — the stale-error trap (audit P0.1)', () => {
  it('clears an unfalsifiable stale error when the project has no build script', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stale-err-'));
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
      name: 'vanilla-app',
      scripts: { start: 'npx serve .', 'codebase:check': 'node .codebase/codebase-check.mjs' },
    }));
    const session: any = { lastBuildError: 'Export encountered an error from a discarded candidate' };
    const gate = await reconcileStaleBuildErrorGate({ session, projectDir: dir });
    expect(gate.gate).toBe(false);
    expect(gate.cleared).toBe(true);
    expect(session.lastBuildError).toBeNull();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('clears the stale error when the project has no package.json at all', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stale-err-nopkg-'));
    const session: any = { lastBuildError: 'vite build failed' };
    const gate = await reconcileStaleBuildErrorGate({ session, projectDir: dir });
    expect(gate.gate).toBe(false);
    expect(session.lastBuildError).toBeNull();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('keeps gating when the project can actually re-run a build', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'stale-err-build-'));
    await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify({
      name: 'bundled-app',
      scripts: { build: 'vite build' },
    }));
    const session: any = { lastBuildError: 'vite build failed: real error' };
    const gate = await reconcileStaleBuildErrorGate({ session, projectDir: dir });
    expect(gate.gate).toBe(true);
    expect(gate.cleared).toBe(false);
    expect(session.lastBuildError).toBe('vite build failed: real error');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is a no-op when there is no pending build error', async () => {
    const session: any = { lastBuildError: null };
    const gate = await reconcileStaleBuildErrorGate({ session, projectDir: '/nonexistent' });
    expect(gate.gate).toBe(false);
    expect(gate.cleared).toBe(false);
  });

  it('attempts the post-repair clearing rebuild whenever a build error is pending, even off the type whitelist', () => {
    // A static-type project with a build script and a pending error must reach
    // the rebuild that clears lastBuildError — otherwise validation can never
    // pass (the trap this fixes).
    expect(shouldAttemptPostRepairBuild({ projectType: 'static', lastBuildError: 'boom' })).toBe(true);
    expect(shouldAttemptPostRepairBuild({ projectType: 'node-backend', lastBuildError: 'boom' })).toBe(true);
    // No pending error and off the whitelist: skip, as today.
    expect(shouldAttemptPostRepairBuild({ projectType: 'static' })).toBe(false);
    // Whitelisted types keep their unconditional rebuild.
    expect(shouldAttemptPostRepairBuild({ projectType: 'nextjs' })).toBe(true);
    expect(shouldAttemptPostRepairBuild({ scaffoldId: 'scaffold-next' })).toBe(true);
  });
});

describe('failed-candidate snapshot retention (audit P4)', () => {
  it('keeps only the most recent snapshots', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'snap-cap-'));
    const root = path.join(dir, '.git', 'codebase-failed-candidates');
    for (let i = 0; i < 8; i += 1) {
      await fs.mkdir(path.join(root, `2026-08-29T00-0${i}-00-000Z-attempt-${i}-qa`), { recursive: true });
    }
    const removed = await pruneFailedCandidateSnapshots(dir, 5);
    expect(removed).toHaveLength(3);
    const left = (await fs.readdir(root)).sort();
    expect(left).toHaveLength(5);
    expect(left[0]).toContain('attempt-3');
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is a no-op when the snapshot dir does not exist', async () => {
    await expect(pruneFailedCandidateSnapshots('/nonexistent-project')).resolves.toEqual([]);
  });
});

describe('smoke timeouts are hard failures', () => {
  it('reports an exhausted timeout as the smoke verdict even after a partial clean audit', async () => {
    // A timeout that audited one route clean used to pass as ok with an
    // advisory note, so a stalled app shipped as verified. The retry policy
    // gives slow infrastructure its one fresh browser; past that the honest
    // verdict is the failure the browser actually saw.
    let calls = 0;
    const result = await smokePreviewWithInfraRetry({
      url: 'http://x/',
      _smokeFn: async () => {
        calls += 1;
        return { ok: false, reason: 'browser-smoke-timeout', partialCleanRoutes: 1, evidence: 'deadline; 1 route(s) audited clean before the stall.' };
      },
      _sleepFn: async () => {},
    });
    expect(calls).toBe(2); // one initial + the timeout kind's single retry
    expect(result).toMatchObject({ ok: false, reason: 'browser-smoke-timeout' });
  });
});

describe('transient hydration mismatch', () => {
  it('retries React hydration races once with a clean reload', async () => {
    const responses = [
      { ok: false, reason: 'browser-runtime-error', evidence: "Hydration failed because the server rendered text didn't match the client." },
      { ok: true },
    ];
    let calls = 0;
    const sleeps: number[] = [];
    const result = await smokePreviewWithInfraRetry({
      url: 'http://x/',
      _smokeFn: async () => responses[Math.min(calls++, responses.length - 1)],
      _sleepFn: async (ms: number) => { sleeps.push(ms); },
    });
    expect(calls).toBe(2);
    expect(sleeps).toHaveLength(1);
    expect(result.ok).toBe(true);
  });

  it('keeps a persistent hydration mismatch as a hard failure after one retry', async () => {
    const mismatch = { ok: false, reason: 'browser-runtime-error', evidence: 'A tree hydrated but some attributes did not match the server-rendered HTML.' };
    let calls = 0;
    const result = await smokePreviewWithInfraRetry({
      url: 'http://x/',
      _smokeFn: async () => { calls += 1; return mismatch; },
      _sleepFn: async () => {},
    });
    expect(calls).toBe(2);
    expect(result).toBe(mismatch);
  });

  it('does not retry other runtime errors', async () => {
    let calls = 0;
    const crash = { ok: false, reason: 'browser-runtime-error', evidence: 'TypeError: x is undefined' };
    const result = await smokePreviewWithInfraRetry({
      url: 'http://x/',
      _smokeFn: async () => { calls += 1; return crash; },
      _sleepFn: async () => {},
    });
    expect(calls).toBe(1);
    expect(result).toBe(crash);
  });
});

describe('infra retry delay indexing (audit T1.4b)', () => {
  it('gives each failure kind its own delay sequence instead of sharing the index', async () => {
    // Old behavior: a 502 burn attempt 0, then a timeout looked up index 1
    // in the timeout's single-entry delay table -> undefined -> gave up
    // with retries left. Each kind now consumes its own sequence.
    const responses = [
      { ok: false, reason: 'browser-resource-error', evidence: '502 script http://x/preview/p/a.js' },
      { ok: false, reason: 'browser-smoke-timeout', evidence: 'deadline' },
      { ok: true },
    ];
    let calls = 0;
    const result = await smokePreviewWithInfraRetry({
      url: 'http://x/',
      _smokeFn: async () => responses[Math.min(calls++, responses.length - 1)],
      _sleepFn: async () => {},
    });
    expect(calls).toBe(3);
    expect(result.ok).toBe(true);
  });
});
