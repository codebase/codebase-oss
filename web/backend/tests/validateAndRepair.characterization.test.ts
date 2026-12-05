/**
 * Characterization tests for validateAndRepair: they pin the exact sequence of
 * client events, log lines, git commits, preview-server calls, and the return
 * shape for each major path through the QA/repair loop, so the loop can be
 * restructured without silently changing what it does.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

const h = vi.hoisted(() => ({
  trace: [] as unknown[][],
  validateResults: [] as Array<{ valid: boolean; warnings: string[] }>,
  ssvResults: [] as Array<unknown>,
  smokeResults: [] as Array<unknown>,
  repairActions: [] as Array<(dir: string) => Promise<number>>,
  projectDir: '',
}));

vi.mock('../lib/logger.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const make = (module: string): unknown => new Proxy({}, {
    get: (_target, level) => {
      if (level === 'child') return () => make(module);
      return (msg: unknown, fields: unknown) => {
        h.trace.push(['log', module, String(level), msg, fields ?? null]);
      };
    },
  });
  return { ...actual, createLogger: (module: string) => make(module) };
});

vi.mock('../agent/buildHelpers.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, (...args: unknown[]) => unknown>>();
  const walk = async (dir: string, prefix = ''): Promise<Array<{ path: string }>> => {
    const out: Array<{ path: string }> = [];
    const entries = await fs.readdir(dir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) out.push(...await walk(path.join(dir, entry.name), rel));
      else out.push({ path: rel });
    }
    return out;
  };
  return {
    ...actual,
    refreshProjectFiles: vi.fn(async (dir: string) => walk(dir)),
    validateBuild: vi.fn(async (_dir: string, files: Array<{ path: string }>, projectType: string) => {
      h.trace.push(['validateBuild', projectType, files.map((f) => f.path)]);
      const next = h.validateResults.shift() || { valid: true, warnings: [] };
      return { valid: next.valid, warnings: [...next.warnings] };
    }),
    gitCommit: vi.fn(async (dir: string, message: string) => {
      h.trace.push(['gitCommit', message]);
      return actual.gitCommit(dir, message);
    }),
    gitRollback: vi.fn(async (dir: string) => {
      h.trace.push(['gitRollback']);
      return actual.gitRollback(dir);
    }),
  };
});

vi.mock('../codex/buildValidator.js', () => ({
  serverSideValidate: vi.fn(async (projectId: string, _dir: string, _files: unknown, projectType: string) => {
    h.trace.push(['serverSideValidate', projectId, projectType]);
    const next = h.ssvResults.shift();
    if (next instanceof Error) throw next;
    return next || { errors: [] };
  }),
}));

vi.mock('../agent/previewSmokeTest.js', () => ({
  previewIntentFromSession: () => 'intent',
  previewCapabilitiesFromSession: () => ['cap'],
  smokePreviewInBrowser: vi.fn(async ({ signal, ...opts }: Record<string, unknown>) => {
    h.trace.push(['smoke', opts, Boolean(signal)]);
    return h.smokeResults.shift() || { ok: true, warnings: [] };
  }),
}));

vi.mock('../services/processManager.js', () => ({
  ensurePreviewRunning: vi.fn(async (args: unknown) => {
    h.trace.push(['ensurePreviewRunning', args]);
    return { ok: true, port: 4100 };
  }),
  startServer: vi.fn(async (projectId: string, _dir: string, port: number, opts: unknown) => {
    h.trace.push(['startServer', projectId, port, opts]);
    return port;
  }),
  stopServer: vi.fn(async (projectId: string) => {
    h.trace.push(['stopServer', projectId]);
  }),
}));

vi.mock('../agent/scaffoldManifest.js', async (importOriginal) => ({
  // The scaffold registry imports the real loader's roots at module load.
  ...(await importOriginal<Record<string, unknown>>()),
  loadScaffoldManifest: vi.fn(async (id: string) => ({ id, previewCwd: '.' })),
}));

vi.mock('../services/providerHealthMonitor.js', () => ({
  isProviderHealthyForRouting: () => true,
}));

vi.mock('../agent/providers.js', () => ({
  createProviderClientWithFallback: vi.fn((provider: string) => {
    h.trace.push(['createProvider', provider]);
    return { provider };
  }),
}));

vi.mock('../agent/toolHandlers.js', () => ({
  createToolHandlers: vi.fn(() => ({})),
}));

vi.mock('../agent/subagent.js', () => ({
  createSubagentHandler: vi.fn(() => () => null),
}));

vi.mock('../agent/scaffoldCommandGuard.js', () => ({
  createCommandGuardHook: vi.fn(() => () => null),
}));

vi.mock('../agent/diagnosticsRunner.js', () => ({
  createSourceDiagnosticsConsumer: vi.fn(() => 'post-edit'),
}));

vi.mock('../agent/systemPrompt.js', () => ({
  buildSystemPrompt: vi.fn(async () => 'SYSTEM'),
}));

vi.mock('../agent/attemptBranch.js', () => ({
  preserveFailedAttempt: vi.fn(({ warnings }: { warnings: string[] }) => {
    h.trace.push(['preserveFailedAttempt', warnings]);
    return { ref: 'refs/codebase/attempts/x', fileCount: 1 };
  }),
  recordPreservedAttempt: vi.fn((session: Record<string, unknown>, attempt: unknown) => {
    session.recorded = attempt;
  }),
}));

vi.mock('../agent/agentLoop.js', () => ({
  agentLoop: vi.fn((opts: Record<string, unknown>) => {
    const tools = (opts.tools as Array<{ function: { name: string } }>).map((t) => t.function.name);
    h.trace.push(['agentLoop', {
      provider: (opts.provider as { provider: string }).provider,
      model: opts.model,
      tools,
      maxTurns: opts.maxTurns,
      requiredToolUntilSuccess: opts.requiredToolUntilSuccess,
      noToolCallDeadlineMs: opts.noToolCallDeadlineMs,
      postEdit: opts.postEdit,
      hasSignal: Boolean(opts.signal),
      guard: (opts.beforeToolCall as (c: unknown) => unknown)({ name: 'read_file', args: { path: 'x' } }),
      firstMessage: String((opts.conversation as { getMessages?: () => Array<{ content: string }> })
        .getMessages?.().at(-1)?.content || '').slice(0, 60),
    }]);
    return 'loop';
  }),
}));

vi.mock('../agent/buildEventProcessor.js', () => ({
  processAgentEvents: vi.fn(async () => {
    const action = h.repairActions.shift();
    const fileCount = action ? await action(h.projectDir) : 0;
    h.trace.push(['processAgentEvents', fileCount]);
    return { fileCount };
  }),
}));

// @ts-expect-error — plain JS module
import { validateAndRepair } from '../agent/buildRepairLoop.js';
// @ts-expect-error — plain JS module
import { qualityBaselineFrom } from '../agent/repair/qualityBaseline.js';
// @ts-expect-error — plain JS module
import { createSubagentHandler } from '../agent/subagent.js';

const overflowEvidence = (px: number) => `mobile horizontal overflow at http://127.0.0.1:3001/preview/proj-1/: document scrollWidth is ${px}px in a 375px viewport; fix content width instead of relying on horizontal scroll.`;
const overflowWarning = (px: number) => `Browser preview check failed: browser-layout-quality-error — ${overflowEvidence(px)}`;

const TOOLS = ['read_file', 'write_file', 'edit_file', 'propose_plan', 'task_create'].map((name) => ({
  type: 'function',
  function: { name, description: name, parameters: { type: 'object', properties: { path: { type: 'string' } } } },
}));

function git(dir: string, cmd: string) {
  return execSync(`git ${cmd}`, { cwd: dir, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

async function makeProject(files: Record<string, string>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'var-char-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), content);
  }
  git(dir, 'init -q');
  git(dir, 'config user.name t');
  git(dir, 'config user.email t@t');
  git(dir, 'add -A');
  git(dir, 'commit -qm base');
  h.projectDir = dir;
  return dir;
}

function writeFileAction(rel: string, content: string) {
  return async (dir: string) => {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), content);
    return 1;
  };
}

function normalize(value: unknown, dir: string, shas: Map<string, string>): unknown {
  const text = JSON.stringify(value, (_key, v) => (v === undefined ? '<undefined>' : v));
  const base = path.basename(dir);
  const real = dir.replace(/^\/var\//, '/private/var/');
  const replaced = text
    .split(real).join('<dir>')
    .split(dir).join('<dir>')
    .split(base).join('<base>')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z/g, '<ts>')
    .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g, '<iso>')
    .replace(/\b[0-9a-f]{40}\b/g, (sha) => {
      if (!shas.has(sha)) shas.set(sha, `<sha${shas.size}>`);
      return shas.get(sha) as string;
    })
    .replace(/"(qaDurationMs|repairDurationMs|at)":\d+/g, '"$1":"<n>"');
  return JSON.parse(replaced);
}

async function run(session: Record<string, unknown>, {
  isFollowUp = false,
  initialWarnings = undefined as string[] | undefined,
} = {}) {
  const dir = session.projectDir as string;
  const shas = new Map<string, string>();
  shas.set(git(dir, 'rev-parse HEAD'), '<base-sha>');
  const events: unknown[][] = [];
  const sendAll = (event: string, payload: unknown) => {
    events.push([event, payload]);
    h.trace.push(['send', event, payload]);
  };
  const result = await validateAndRepair(
    session,
    sendAll,
    isFollowUp,
    TOOLS,
    initialWarnings ? { initialWarnings } : undefined,
  );
  const commits = git(dir, 'log --format=%s').split('\n');
  const snapshot = normalize({
    trace: h.trace,
    result: {
      ...result,
      files: result.files.map((f: { path: string }) => f.path),
      qaDurationMs: typeof result.qaDurationMs,
      repairDurationMs: typeof result.repairDurationMs,
    },
    commits,
    session: {
      lastBuildError: session.lastBuildError ?? null,
      lastValidationWarnings: session.lastValidationWarnings,
      devServerPort: session.devServerPort ?? null,
      projectType: session.projectType ?? null,
      phase: session.phase ?? null,
      buildProgress: session.buildProgress ?? null,
      qaFailedCandidates: session.qaFailedCandidates ?? null,
      recoveryEscalation: (session.currentRoutingReceipt as Record<string, unknown> | undefined)?.recoveryEscalation ?? null,
    },
  }, dir, shas);
  await fs.rm(dir, { recursive: true, force: true });
  // One line per trace entry keeps the pinned sequence reviewable as a diff.
  const { trace, ...rest } = snapshot as { trace: unknown[] } & Record<string, unknown>;
  return [
    ...trace.map((entry) => JSON.stringify(entry)),
    ...Object.entries(rest).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
  ];
}

function baseSession(dir: string, extra: Record<string, unknown> = {}) {
  return {
    sessionId: 'sess-1',
    projectId: 'proj-1',
    projectDir: dir,
    provider: 'openai',
    model: 'gpt-x',
    prompt: 'Build a todo app',
    preBuildCommitHash: git(dir, 'rev-parse HEAD'),
    conversation: { addMessage: () => {} },
    ...extra,
  };
}

beforeEach(() => {
  h.trace.length = 0;
  h.validateResults.length = 0;
  h.ssvResults.length = 0;
  h.smokeResults.length = 0;
  h.repairActions.length = 0;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('validateAndRepair characterization', () => {
  it('accepts a static build that passes every gate on the first pass', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'ok' });
    h.smokeResults.push({ ok: true, warnings: [{ code: 'soft', evidence: 'soft note' }] });
    expect(await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }))).toMatchSnapshot();
  });

  it('returns early in harness mode once static checks pass', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>' });
    expect(await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', _harnessMode: true }))).toMatchSnapshot();
  });

  it('browser-smokes each tree state once: the first pass plus one per repair', async () => {
    // Not a snapshot: a plain budget. The bundler no longer smokes before the
    // loop and the final state sync skips the browser, so every browser smoke
    // of a build comes from here — one per candidate tree, each through the
    // single retry policy.
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    h.smokeResults.push({ ok: false, reason: 'browser-runtime-error', evidence: 'TypeError: x is undefined' });
    h.smokeResults.push({ ok: true });
    h.repairActions.push(writeFileAction('src/app.js', 'v2'));
    await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }));
    const smokes = h.trace.filter((entry) => entry[0] === 'smoke');
    expect(smokes).toHaveLength(2);
  });

  it('re-smokes a repaired blank page and keeps rejecting it while the console still throws', async () => {
    // Session 9f12533a: the first smoke saw a blank content area, one repair
    // mounted the root, and the build shipped with the store subscriber still
    // throwing on every update. The repaired tree gets its own full smoke,
    // and a runtime error there is the loop's verdict, not a note.
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    const runtime = "Store subscriber failed ReferenceError: Cannot access 'openCreator' before initialization";
    h.smokeResults.push({ ok: false, reason: 'browser-content-error', evidence: 'blank content area at http://127.0.0.1:3001/preview/proj-1/: the app root likely failed to mount' });
    h.smokeResults.push({ ok: false, reason: 'browser-runtime-error', evidence: runtime });
    h.smokeResults.push({ ok: false, reason: 'browser-runtime-error', evidence: runtime });
    h.repairActions.push(writeFileAction('src/app.js', 'v2'), writeFileAction('src/app.js', 'v3'));
    const lines = await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }));
    const smokes = h.trace.filter((entry) => entry[0] === 'smoke');
    expect(smokes).toHaveLength(3);
    const result = JSON.parse(lines.find((line) => line.startsWith('result: '))!.slice('result: '.length));
    expect(result.valid).toBe(false);
    expect(result.repairAttempts).toBe(2);
    // Both repaired trees were judged by their own smoke and failed on the error.
    const verdicts = h.trace
      .filter((entry) => entry[0] === 'send' && entry[1] === 'progress' && (entry[2] as { data?: string })?.data === 'browser-preview-check')
      .map((entry) => (entry[2] as { message: string }).message);
    expect(verdicts).toHaveLength(3);
    expect(verdicts.slice(1)).toEqual([
      `Preview check: Browser preview check failed: browser-runtime-error — ${runtime}`,
      `Preview check: Browser preview check failed: browser-runtime-error — ${runtime}`,
    ]);
  });

  it('runs two model repairs across server-side and browser failures before passing', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    h.ssvResults.push({ errors: [{ message: 'preview returned 500' }] });
    h.smokeResults.push({ ok: false, reason: 'browser-runtime-error', evidence: 'TypeError: x is undefined' });
    h.smokeResults.push({ ok: true });
    h.repairActions.push(writeFileAction('src/app.js', 'v2'), writeFileAction('src/app.js', 'v3'));
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
      buildProgress: { lastStep: 'x' },
      currentRoutingReceipt: {},
    }))).toMatchSnapshot();
  });

  it('rolls a follow-up back when the repair turn changes no source', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    await fs.writeFile(path.join(dir, 'src/app.js'), 'follow-up edit');
    git(dir, 'commit -qam followup');
    h.validateResults.push({ valid: false, warnings: ['missing-entry: index.html has no script'] });
    const session = baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' });
    session.preBuildCommitHash = git(dir, 'rev-parse HEAD~1');
    expect(await run(session, { isFollowUp: true })).toMatchSnapshot();
  });

  it('restores the best initial candidate after repairs make things worse', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    h.validateResults.push(
      { valid: false, warnings: ['w1'] },
      { valid: false, warnings: ['w1', 'w2'] },
      { valid: false, warnings: ['w1', 'w2', 'w3'] },
    );
    h.repairActions.push(writeFileAction('src/app.js', 'v2'), writeFileAction('src/app.js', 'v3'));
    expect(await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }))).toMatchSnapshot();
  });

  it('fails without repair when model repair is disabled and no deterministic fix applies', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>' });
    h.validateResults.push({ valid: false, warnings: ['w1'] });
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
      _skipModelRepair: true,
    }))).toMatchSnapshot();
  });

  it('restarts a live Next preview before QA and after a navigation abort', async () => {
    const dir = await makeProject({ 'app/page.tsx': 'export default function P() { return null; }' });
    h.smokeResults.push(
      {
        ok: false,
        reason: 'browser-smoke-failed',
        evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/proj-1/',
      },
      { ok: true, warnings: [] },
    );
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 4300,
    }))).toMatchSnapshot();
  });

  it('reports a failed controlled restart as the smoke verdict', async () => {
    const dir = await makeProject({ 'app/page.tsx': 'export default function P() { return null; }' });
    const pm = await import('../services/processManager.js');
    (pm.startServer as unknown as ReturnType<typeof vi.fn>)
      .mockImplementationOnce(async () => 4301)
      .mockImplementationOnce(async () => { throw new Error('port busy'); });
    h.smokeResults.push({
      ok: false,
      reason: 'browser-smoke-failed',
      evidence: 'page.goto: net::ERR_ABORTED at http://127.0.0.1:3001/preview/proj-1/',
    });
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 4300,
      _skipModelRepair: true,
    }))).toMatchSnapshot();
  });

  it('retries an untouched-root no-op repair once with the root-only tool policy', async () => {
    const dir = await makeProject({ 'src/App.tsx': 'starter', 'index.html': '<div id=root></div>' });
    h.validateResults.push(
      { valid: false, warnings: ['The default React starter is still the root app; replace src/App.tsx with the requested UI'] },
      { valid: false, warnings: ['The default React starter is still the root app; replace src/App.tsx with the requested UI'] },
    );
    h.repairActions.push(async () => 0, writeFileAction('src/App.tsx', 'real app'));
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-react',
      provider: 'codebase-qwen',
      model: 'q27fp8',
      currentRoutingReceipt: { deterministicRecovery: { reason: 'validate-files-after-model-timeout' } },
    }))).toMatchSnapshot();
  });

  it('retries a missing-route no-op repair once before rolling back', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>' });
    h.smokeResults.push(
      { ok: false, reason: 'browser-route-error', evidence: '404 document http://127.0.0.1:3001/preview/proj-1/about' },
      { ok: false, reason: 'browser-route-error', evidence: '404 document http://127.0.0.1:3001/preview/proj-1/about' },
    );
    expect(await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }))).toMatchSnapshot();
  });

  it('feeds pending initial warnings into a repair and clears a stale build error', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>' });
    h.repairActions.push(writeFileAction('index.html', '<main>fixed</main>'));
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
      lastBuildError: 'stale failure',
    }), { initialWarnings: ['Browser preview check failed: browser-runtime-error — hydration', ''] })).toMatchSnapshot();
  });

  it('accepts a follow-up whose only failure predates it, without repair or rollback', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    await fs.writeFile(path.join(dir, 'src/app.js'), 'dark mode toggle');
    git(dir, 'commit -qam followup');
    h.smokeResults.push({ ok: false, reason: 'browser-layout-quality-error', evidence: overflowEvidence(488) });
    const session = baseSession(dir, {
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
      qualityBaseline: qualityBaselineFrom([overflowWarning(476)], 1),
    });
    session.preBuildCommitHash = git(dir, 'rev-parse HEAD~1');
    expect(await run(session, { isFollowUp: true })).toMatchSnapshot();
  });

  it('repairs only the findings a follow-up introduced', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    await fs.writeFile(path.join(dir, 'src/app.js'), 'dark mode toggle');
    git(dir, 'commit -qam followup');
    h.validateResults.push({ valid: false, warnings: ['missing-entry: index.html has no script'] });
    h.smokeResults.push({ ok: false, reason: 'browser-layout-quality-error', evidence: overflowEvidence(490) });
    h.repairActions.push(writeFileAction('index.html', '<main>hi</main><script src="src/app.js"></script>'));
    const session = baseSession(dir, {
      scaffoldId: 'scaffold-vanilla',
      projectType: 'static',
      qualityBaseline: qualityBaselineFrom([overflowWarning(476)], 1),
    });
    session.preBuildCommitHash = git(dir, 'rev-parse HEAD~1');
    expect(await run(session, {
      isFollowUp: true,
      initialWarnings: [overflowWarning(482)],
    })).toMatchSnapshot();
  });

  it('relies on browser smoke when server-side validation keeps throwing', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>' });
    h.ssvResults.push(new Error('router down'), new Error('router down again'));
    expect(await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }))).toMatchSnapshot();
  });

  // The fixture has no node_modules, so the live typecheck cannot spawn tsc.
  // That is a platform gap, not an app error: the loop falls back to the
  // controlled rebuild instead of spending a model repair on the spawn error.
  it('gates on a pending build error and rebuilds a live Next repair when tsc is missing', async () => {
    const dir = await makeProject({
      'package.json': JSON.stringify({ scripts: { build: 'node -e ""' } }),
      'tsconfig.json': '{}',
      'app/page.tsx': 'export default function P() { return null; }',
    });
    h.repairActions.push(writeFileAction('app/about/page.tsx', 'export default function A() { return null; }'));
    expect(await run(baseSession(dir, {
      scaffoldId: 'scaffold-next',
      projectType: 'nextjs',
      devServerPort: 4400,
      lastBuildError: 'Type error: x',
      _harnessMode: true,
    }))).toMatchSnapshot();
  });

  it('gives the repair subagent the scaffold context its shell guard needs', async () => {
    const dir = await makeProject({ 'index.html': '<main>hi</main>', 'src/app.js': 'v1' });
    h.validateResults.push({ valid: false, warnings: ['w1'] }, { valid: true, warnings: [] });
    h.repairActions.push(writeFileAction('src/app.js', 'v2'));
    vi.mocked(createSubagentHandler).mockClear();
    await run(baseSession(dir, { scaffoldId: 'scaffold-vanilla', projectType: 'static' }));
    expect(createSubagentHandler).toHaveBeenCalledWith(expect.objectContaining({
      scaffoldId: 'scaffold-vanilla',
      sessionId: 'sess-1',
      projectId: 'proj-1',
    }));
  });
});
