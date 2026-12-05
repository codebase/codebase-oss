import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { flag } from '../../lib/env.js';
import { agentLoop } from '../agentLoop.js';
import { runReviewSubagent } from '../reviewSubagent.js';
import { createGovernor, isGovernorEnabled } from '../governor.js';
import { resolveWrapUpPolicy } from '../wrapUpPolicy.js';
import { resolveTurnParams } from '../thinkingPolicy.js';
import { REVIEW_FIX_MAX_TURNS, shouldReviewAfterDone } from './completionGates.js';
import { scheduleAdvisoryReview } from './advisoryReview.js';
import { gitCommit } from '../buildHelpers.js';
import {
  runRepairBuild,
  runRepairTypecheck,
  shouldRunPostRepairBuild,
  shouldTypecheckLiveNextRepair,
} from '../repair/checks.js';
import { createCommandGuardHook } from '../scaffoldCommandGuard.js';
import { drainSteeringMessages } from '../steeringMessages.js';
import { createProviderClientWithFallback as createProviderClient } from '../providers.js';
import { recordProviderFallback } from '../providerFallbackReceipt.js';
import { createToolHandlers } from '../toolHandlers.js';
import { TOOL_DEFINITIONS, getBackendToolDefinitions } from '../toolDefinitions.js';
import { createSubagentHandler, getSubagentToolDefinition } from '../subagent.js';
import { getProviderEndpoint } from '../../providers/registry.js';
import { processAgentEvents } from '../buildEventProcessor.js';
import { buildRunFor } from '../buildRun.js';
import { createSourceDiagnosticsConsumer } from '../diagnosticsRunner.js';
import {
  finishBuildTimelinePhase,
  startBuildTimelinePhase,
} from '../build/timelinePhases.js';
import {
  boundedFirstBuildOf,
  directBuildToolDecision,
  isDirectBuild,
} from '../../services/buildWorkflowPolicy.js';

const FIRST_BUILD_MAX_TURNS = 250;
const FOLLOW_UP_MAX_TURNS = 120;
const RETRY_MAX_TURNS = 10;
const RETRYABLE_ZERO_TOOL_DONE_REASONS = new Set([
  'complete',
  'governor_repeated-output',
  'governor_too-many-nudges',
  'governor_stuck-repetition',
  // Watchdog-severed thinking streams no longer masquerade as 'complete'
  // (audit A4); they stay eligible for the stronger-directive retry.
  'stuck_thinking',
]);
const execFileAsync = promisify(execFile);
const CATASTROPHIC_SOURCE_RE = /(?:=\s*;|(?:export|return|throw)\s*;)\s*$/m;
const PROJECT_CHANGE_PATHSPECS = [
  '.',
  ':(exclude)AGENTS.md',
  ':(exclude)CONVERSATION.md',
  ':(exclude).codebase-metadata.json',
  ':(exclude)plan.md',
  ':(exclude).phrase',
  ':(exclude).codebase/**',
  ':(exclude).conversation-history/**',
  ':(exclude).tool-results/**',
  ':(exclude)*.tsbuildinfo',
  ':(exclude)**/*.tsbuildinfo',
  ':(exclude)next-env.d.ts',
  ':(exclude)**/next-env.d.ts',
  ':(exclude).eslintcache',
  ':(exclude)**/.eslintcache',
  ':(exclude)**/.cache/**',
  ':(exclude)**/.svelte-kit/**',
  ':(exclude)**/.vite/**',
  ':(exclude)coverage/**',
];
const MAX_FINGERPRINT_FILE_BYTES = 16 * 1024 * 1024;
const BUILD_BOOKKEEPING_TOOLS = new Set([
  'propose_plan',
  'task_create',
  'task_update',
  'task_list',
]);
const ZERO_TOOL_FOLLOW_UP_RECOVERY_HIDDEN_TOOLS = new Set([
  'shell',
  'dispatch_agent',
  ...BUILD_BOOKKEEPING_TOOLS,
]);

export function selectBuildTurnTools(allTools, {
  session = {},
  isFollowUp = false,
  boundedInitialGame = false,
} = {}) {
  const boundedGameBuild = Boolean(boundedFirstBuildOf(session.scaffoldId))
    && (!isFollowUp || boundedInitialGame);
  const directBuild = isDirectBuild({ session });
  if (!boundedGameBuild && !directBuild) return allTools;
  return allTools.filter((tool) => {
    const name = tool?.function?.name;
    if (BUILD_BOOKKEEPING_TOOLS.has(name)) return false;
    // Existing-app edits already receive a bounded current-source snapshot,
    // and the platform owns dependency install, build, and browser QA after
    // the edit. Shell access before a source change duplicated that work and
    // let a focused responsive fix spend its whole Qwen turn attempting an
    // unavailable browser. Keep initial generation unchanged; make direct
    // follow-ups use the purpose-built source/image/backend tools instead.
    // `execute` goes with it: with shell hidden, the 2026-10-03 production
    // follow-ups reached for the JS isolate as a stand-in ("check via shell
    // next"), burning turns and a stall nudge on a tool that cannot run the
    // scaffold check either.
    if (isFollowUp && directBuild && (name === 'shell' || name === 'execute')) return false;
    return true;
  });
}

export function selectZeroToolRecoveryTools(allTools = [], { isFollowUp = false } = {}) {
  if (!isFollowUp) return allTools;
  return allTools.filter((tool) => !ZERO_TOOL_FOLLOW_UP_RECOVERY_HIDDEN_TOOLS
    .has(tool?.function?.name));
}

export function activeToolDecision(activeTools = [], toolCall = {}) {
  const activeNames = new Set(activeTools
    .map((tool) => tool?.function?.name)
    .filter(Boolean));
  if (activeNames.has(toolCall?.name)) return null;
  return {
    allow: false,
    reason: 'tool-unavailable-this-turn',
    message: `Tool ${toolCall?.name || '(unknown)'} is not available in this turn. `
      + 'Use one of the source, image, or backend tools provided for this request.',
  };
}

function parseNullSeparated(value) {
  return value.split('\0').map((item) => item.trim()).filter(Boolean);
}

async function hashWorktreeFile(projectDir, relativePath) {
  try {
    const absolutePath = path.join(projectDir, relativePath);
    const stat = await fs.stat(absolutePath);
    if (!stat.isFile()) return `non-file:${stat.mode}`;
    if (stat.size > MAX_FINGERPRINT_FILE_BYTES) {
      return `large:${stat.size}:${Math.trunc(stat.mtimeMs)}`;
    }
    const source = await fs.readFile(absolutePath);
    return `worktree:${createHash('sha256').update(source).digest('hex')}`;
  } catch (error) {
    return error?.code === 'ENOENT' ? 'deleted' : `unreadable:${error?.code || 'unknown'}`;
  }
}

/**
 * Snapshot user-owned project files without counting Codebase's conversation,
 * task, or runtime metadata. Clean tracked files use Git's index blob hash;
 * only dirty/untracked files require reading from disk.
 */
export async function captureProjectWorktreeState(projectDir) {
  if (!projectDir) return null;
  try {
    const [trackedResult, dirtyResult, untrackedResult] = await Promise.all([
      execFileAsync('git', ['ls-files', '-s', '-z', '--', ...PROJECT_CHANGE_PATHSPECS], {
        cwd: projectDir,
        encoding: 'utf-8',
        maxBuffer: 8 * 1024 * 1024,
      }),
      execFileAsync('git', ['diff', '--name-only', '-z', 'HEAD', '--', ...PROJECT_CHANGE_PATHSPECS], {
        cwd: projectDir,
        encoding: 'utf-8',
        maxBuffer: 4 * 1024 * 1024,
      }),
      execFileAsync('git', ['ls-files', '--others', '--exclude-standard', '-z', '--', ...PROJECT_CHANGE_PATHSPECS], {
        cwd: projectDir,
        encoding: 'utf-8',
        maxBuffer: 4 * 1024 * 1024,
      }),
    ]);

    const files = new Map();
    for (const record of parseNullSeparated(trackedResult.stdout)) {
      const tab = record.indexOf('\t');
      if (tab < 0) continue;
      const metadata = record.slice(0, tab).split(/\s+/);
      const relativePath = record.slice(tab + 1);
      const blobHash = metadata[1];
      if (relativePath && blobHash) files.set(relativePath, `index:${blobHash}`);
    }

    const worktreePaths = new Set([
      ...parseNullSeparated(dirtyResult.stdout),
      ...parseNullSeparated(untrackedResult.stdout),
    ]);
    await Promise.all([...worktreePaths].map(async (relativePath) => {
      files.set(relativePath, await hashWorktreeFile(projectDir, relativePath));
    }));
    return files;
  } catch {
    return null;
  }
}

export async function findProjectWorktreeChanges(projectDir, beforeState) {
  if (!(beforeState instanceof Map)) return [];
  const afterState = await captureProjectWorktreeState(projectDir);
  if (!(afterState instanceof Map)) return [];
  const paths = new Set([...beforeState.keys(), ...afterState.keys()]);
  return [...paths]
    .filter((relativePath) => beforeState.get(relativePath) !== afterState.get(relativePath))
    .sort();
}

export async function readProjectHeadCommit(projectDir) {
  try {
    const result = await execFileAsync('git', ['rev-parse', 'HEAD'], {
      cwd: projectDir,
      encoding: 'utf-8',
    });
    return result.stdout.trim() || null;
  } catch {
    return null;
  }
}

async function listProjectChangesSince(projectDir, sourceRef) {
  const [trackedResult, untrackedResult] = await Promise.all([
    execFileAsync('git', [
      'diff', '--name-only', '-z', sourceRef, '--', ...PROJECT_CHANGE_PATHSPECS,
    ], { cwd: projectDir, encoding: 'utf-8', maxBuffer: 4 * 1024 * 1024 }),
    execFileAsync('git', [
      'ls-files', '--others', '--exclude-standard', '-z', '--', ...PROJECT_CHANGE_PATHSPECS,
    ], { cwd: projectDir, encoding: 'utf-8', maxBuffer: 4 * 1024 * 1024 }),
  ]);
  return [...new Set([
    ...parseNullSeparated(trackedResult.stdout),
    ...parseNullSeparated(untrackedResult.stdout),
  ])].sort();
}

/**
 * Capture a cancellation baseline only when user source/config paths are clean.
 * Runtime metadata and conversation files are excluded by the shared pathspec.
 */
export async function captureCancellationRollbackBaseline(projectDir) {
  const head = await readProjectHeadCommit(projectDir);
  if (!head) return { enabled: false, reason: 'missing-head', head: null };
  try {
    const paths = await listProjectChangesSince(projectDir, head);
    return paths.length === 0
      ? { enabled: true, reason: 'clean', head, paths: [] }
      : { enabled: false, reason: 'dirty-source-baseline', head, paths };
  } catch {
    return { enabled: false, reason: 'status-failed', head, paths: [] };
  }
}

/** Restore the last committed user source after an explicit cancellation. */
export async function restoreCancelledProjectWorktree(projectDir, baseline) {
  if (!baseline?.enabled || !baseline.head) {
    return {
      restored: false,
      reason: baseline?.reason || 'missing-baseline',
      paths: baseline?.paths || [],
    };
  }
  const changedPaths = await listProjectChangesSince(projectDir, baseline.head);

  const currentHead = await readProjectHeadCommit(projectDir);
  if (!currentHead) return { restored: false, reason: 'missing-current-head', paths: changedPaths };
  if (currentHead !== baseline.head) {
    await execFileAsync('git', ['reset', '--mixed', baseline.head], {
      cwd: projectDir,
      encoding: 'utf-8',
    });
  }
  await execFileAsync('git', [
    'restore', `--source=${baseline.head}`, '--worktree', '--', ...PROJECT_CHANGE_PATHSPECS,
  ], { cwd: projectDir, encoding: 'utf-8' });
  await execFileAsync('git', ['clean', '-fd', '--', ...PROJECT_CHANGE_PATHSPECS], {
    cwd: projectDir,
    encoding: 'utf-8',
  });

  const remaining = await listProjectChangesSince(projectDir, baseline.head);
  return remaining.length === 0
    ? { restored: true, reason: changedPaths.length ? 'restored' : 'no-source-changes', paths: changedPaths }
    : { restored: false, reason: 'verification-failed', paths: remaining };
}

export async function captureCatastrophicallyDamagedTrackedFiles(projectDir) {
  if (!projectDir) return [];
  let candidates;
  try {
    const [dirtyResult, trackedResult] = await Promise.all([
      execFileAsync('git', ['diff', '--name-only', '--diff-filter=M', '--'], {
        cwd: projectDir,
        encoding: 'utf-8',
      }),
      execFileAsync('git', ['ls-files', '-z'], {
        cwd: projectDir,
        encoding: 'utf-8',
        maxBuffer: 4 * 1024 * 1024,
      }),
    ]);
    const dirty = dirtyResult.stdout.split(/\r?\n/).map((file) => file.trim()).filter(Boolean);
    const tracked = trackedResult.stdout.split('\0').map((file) => file.trim()).filter(Boolean);
    candidates = [...new Set([...dirty, ...tracked])];
  } catch {
    return [];
  }

  const damaged = [];
  for (const relativePath of candidates) {
    if (relativePath.startsWith('.git/') || relativePath.includes('..')) continue;
    try {
      const absolutePath = path.join(projectDir, relativePath);
      const stat = await fs.stat(absolutePath);
      if (!stat.isFile() || stat.size > 200) continue;
      const source = await fs.readFile(absolutePath, 'utf-8');
      if (source.length <= 200 && CATASTROPHIC_SOURCE_RE.test(source.trim())) {
        damaged.push(relativePath);
      }
    } catch {
      // Deleted and binary files are outside this narrow recovery path.
    }
  }
  return damaged;
}

export async function findResolvedCatastrophicDamage(projectDir, damagedFiles = []) {
  const resolved = [];
  for (const relativePath of damagedFiles) {
    try {
      const source = await fs.readFile(path.join(projectDir, relativePath), 'utf-8');
      if (source.length >= 1_000 && !CATASTROPHIC_SOURCE_RE.test(source.trim())) {
        resolved.push(relativePath);
      }
    } catch {
      // A missing file is not a successful restoration.
    }
  }
  return resolved;
}

export async function restoreCatastrophicallyTruncatedTrackedFiles(projectDir) {
  if (!projectDir) return [];
  let dirty;
  let lastCommit;
  try {
    const [dirtyResult, commitResult] = await Promise.all([
      execFileAsync('git', ['diff', '--name-only', '--diff-filter=M', '--'], {
        cwd: projectDir,
        encoding: 'utf-8',
      }),
      execFileAsync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', 'HEAD'], {
        cwd: projectDir,
        encoding: 'utf-8',
      }),
    ]);
    dirty = new Set(dirtyResult.stdout.split(/\r?\n/).map((file) => file.trim()).filter(Boolean));
    lastCommit = commitResult.stdout.split(/\r?\n/).map((file) => file.trim()).filter(Boolean);
  } catch {
    return [];
  }

  const changed = [...new Set([...dirty, ...lastCommit])];
  const restored = [];
  for (const relativePath of changed) {
    if (relativePath.startsWith('.git/') || relativePath.includes('..')) continue;
    const absolutePath = path.join(projectDir, relativePath);
    let current;
    let previous;
    try {
      current = await fs.readFile(absolutePath, 'utf-8');
      if (current.length > 200 || !CATASTROPHIC_SOURCE_RE.test(current.trim())) continue;
      const priorRef = dirty.has(relativePath) ? 'HEAD' : 'HEAD^';
      const result = await execFileAsync('git', ['show', `${priorRef}:${relativePath}`], {
        cwd: projectDir,
        encoding: 'utf-8',
        maxBuffer: 2 * 1024 * 1024,
      });
      previous = result.stdout;
    } catch {
      continue;
    }
    if (previous.length < 1_000) continue;
    await fs.writeFile(absolutePath, previous);
    restored.push(relativePath);
  }
  return restored;
}

export function isRetryableZeroToolResult(
  result,
  { aborted = false } = {},
) {
  return !aborted
    && result?.fileCount === 0
    && RETRYABLE_ZERO_TOOL_DONE_REASONS.has(result?.doneEvent?.reason);
}

export function shouldForceToolChoiceForZeroToolRetry(providerId, doneReason) {
  return RETRYABLE_ZERO_TOOL_DONE_REASONS.has(doneReason);
}

export function zeroToolRecoveryTarget(session = {}) {
  if (session.model === 'q27fp8' || session.provider === 'codebase-qwen') {
    return { provider: 'deepseek', model: 'deepseek-v4-pro' };
  }
  return { provider: session.provider, model: session.model };
}

export function zeroToolRecoveryDirective({ isFollowUp = false, scaffoldId = null } = {}) {
  if (isFollowUp) {
    return 'You did not change any project files. Implement the latest user request now. '
      + 'The platform already owns build and browser verification, so do not run shell commands, '
      + 'builds, tests, or browser diagnostics. Use the source already in context; inspect or search '
      + 'once only if the target is unclear, then call edit_file, multi_edit, or write_file. '
      + 'Reply only with tool calls — no plain text.';
  }
  const bounded = boundedFirstBuildOf(scaffoldId);
  if (bounded) {
    return `You did not write any files in the previous turn. Rewrite ${bounded.entry} now `
      + 'with the requested complete playable game. Do not plan, create tasks, read more files, '
      + 'or explain. Reply only with the write_file tool call.';
  }
  return 'You did not write any files in the previous turn. Use write_file now '
    + 'to implement the work outlined in plan.md. Reply only with tool calls '
    + '— no plain text.';
}

export function createZeroToolRecoveryGovernor(session, { isFollowUp = false, carryFrom = null } = {}) {
  return createGovernor({
    enabled: isGovernorEnabled(session),
    sessionId: session?.sessionId,
    session,
    allowPostWriteCompletion: isFollowUp,
    // Keep the original build's wall-clock budget (audit A6).
    carryStartedAt: carryFrom?.startedAt ?? null,
    wrapUp: resolveWrapUpPolicy({ isFollowUp, scaffoldId: session?.scaffoldId }),
  });
}

export async function executeZeroToolRecovery({
  session,
  buildRun = buildRunFor(session),
  receipt,
  model,
  signal,
  run,
}) {
  receipt.status = 'running';
  receipt.executedAt = Date.now();
  buildRun.routingReceipt.actualModel = model;
  let result;
  try {
    result = await run();
    const doneReason = result?.doneEvent?.reason || 'missing-done-event';
    receipt.status = signal?.aborted || doneReason === 'aborted'
      ? 'aborted'
      : doneReason === 'complete' ? 'completed' : 'failed';
    receipt.fileCount = result?.fileCount ?? 0;
    receipt.doneReason = doneReason;
    return result;
  } catch (error) {
    receipt.status = signal?.aborted ? 'aborted' : 'failed';
    receipt.doneReason = signal?.aborted ? 'aborted' : 'error';
    throw error;
  } finally {
    receipt.completedAt = Date.now();
  }
}

export function createZeroToolRecoveryLoop({
  provider,
  session,
  run = buildRunFor(session),
  providerId,
  model,
  conversation,
  allTools,
  toolHandlers,
  abortController,
  required,
  postEdit,
  originalIsFollowUp = false,
  onLoopOptions,
  governor: carryFromGovernor = null,
  onActivity = null,
}) {
  const loopOptions = {
    provider,
    session,
    run,
    providerId,
    model,
    conversation,
    allTools: selectZeroToolRecoveryTools(allTools, { isFollowUp: originalIsFollowUp }),
    toolHandlers,
    abortController,
    isFollowUp: true,
    boundedInitialGame: !originalIsFollowUp,
    required,
    maxTurns: RETRY_MAX_TURNS,
    postEdit,
    governor: createZeroToolRecoveryGovernor(session, { isFollowUp: originalIsFollowUp, carryFrom: carryFromGovernor }),
    onActivity,
  };
  onLoopOptions?.(loopOptions);
  return createLoop(loopOptions);
}

export function createAgentRuntime({
  session,
  projectDir,
  isFollowUp = false,
  sendAll,
  abortController,
  log,
}) {
  const provider = createProviderClient(session.provider, {
    onFallback: (fallback) => recordProviderFallback(session, fallback, sendAll),
  });
  const toolHandlers = createToolHandlers(projectDir, {
    sessionId: session.sessionId,
    projectId: session.projectId,
    scaffoldId: session.scaffoldId,
    session,
    sendAll,
  });

  // Seed the file cache with scaffold files so the read-before-edit guard
  // allows the model to overwrite them on the first build without reading
  // each one explicitly.
  if (session.fileStateCache && !session._scaffoldSeeded) {
    session.fileStateCache.seedFromDirectory(projectDir);
    session._scaffoldSeeded = true;
    log.info('File cache seeded from project directory', {
      sessionId: session.sessionId,
      entries: session.fileStateCache.size(),
    });
  }

  toolHandlers.dispatch_agent = createSubagentHandler({
    session,
    // Own client, no receipt hook: a subagent's fallback must not relabel
    // what the build ran on. Its usage carries the served model anyway.
    provider: createProviderClient(session.provider),
    model: session.model,
    projectPath: projectDir,
    currentDepth: 0,
    signal: abortController.signal,
    sessionId: session.sessionId,
    projectId: session.projectId,
    scaffoldId: session.scaffoldId,
  });

  const allTools = [
    ...TOOL_DEFINITIONS,
    ...(session.projectId ? getBackendToolDefinitions({ session }) : []),
    getSubagentToolDefinition(),
  ];

  const governor = createGovernor({
    enabled: isGovernorEnabled(session),
    sessionId: session.sessionId,
    session,
    allowPostWriteCompletion: isFollowUp,
    completeOnSuccessfulScaffoldCheck: !isFollowUp && isDirectBuild({ session }),
    wrapUp: resolveWrapUpPolicy({ isFollowUp, scaffoldId: session.scaffoldId }),
  });
  if (governor.enabled) {
    log.info('Governor enabled', { sessionId: session.sessionId });
  }

  return {
    provider,
    toolHandlers,
    allTools,
    governor,
  };
}

function createLoop({
  provider,
  session,
  run = buildRunFor(session),
  providerId = session.provider,
  model = session.model,
  conversation,
  allTools,
  toolHandlers,
  abortController,
  isFollowUp,
  governor,
  required = false,
  maxTurns,
  postEdit = null,
  boundedInitialGame = false,
  onActivity = null,
}) {
  // Default to `auto` (the Claude Code posture): let the model decide to call
  // tools. Only force `required` when (a) a prior zero-tool turn triggered the
  // watchdog retry (`required` arg), (b) the model is explicitly flagged
  // `forceToolChoice` in the registry as needing it to write files at all, or
  // (c) the global FORCE_BUILD_TOOL_CHOICE revert switch is on. The governor +
  // zero-tool-turn watchdog catch prose-only turns regardless — so forcing is
  // a crutch, not a requirement, and it's the thing that broke tool parsers
  // (in-house d4f/qwen return empty tool_calls under `required`).
  const endpoint = getProviderEndpoint(providerId, model);
  const forceTools = flag('FORCE_BUILD_TOOL_CHOICE', false)
    || endpoint?.forceToolChoice === true
    || endpoint?.defaultParams?.forceToolChoice === true;
  const commandGuard = createCommandGuardHook(session, run);
  const activeTools = selectBuildTurnTools(allTools, { session, isFollowUp, boundedInitialGame });
  const beforeToolCall = async (toolCall) => (
    directBuildToolDecision({ session }, toolCall)
    || activeToolDecision(activeTools, toolCall)
    || commandGuard(toolCall)
  );
  return agentLoop({
    provider,
    model,
    conversation,
    tools: activeTools,
    toolHandlers,
    signal: abortController.signal,
    maxTurns: maxTurns ?? (isFollowUp ? FOLLOW_UP_MAX_TURNS : FIRST_BUILD_MAX_TURNS),
    session,
    toolChoice: (required || forceTools) ? 'required' : 'auto',
    governor,
    beforeToolCall,
    getSteeringMessages: () => drainSteeringMessages(session),
    postEdit,
    onActivity,
    turnParams: resolveTurnParams({ providerId, model, isFollowUp }),
  });
}

function startBuildHeartbeat({ run, sendAll, getLastActionTime }) {
  return setInterval(() => {
    const elapsedMs = run?.startedAt ? Date.now() - run.startedAt : 0;
    sendAll('heartbeat', {
      elapsedMs,
      phase: 'building',
      stepCount: run?.progress?.steps?.length || 0,
      sinceLastActionMs: Date.now() - getLastActionTime(),
    });
  }, 5_000);
}

async function runPrimaryLoop({
  loop,
  session,
  run,
  sendAll,
  actionLog,
  isFollowUp,
  touchAction,
  log,
}) {
  const [damagedBeforeTurn, worktreeBeforeTurn] = await Promise.all([
    captureCatastrophicallyDamagedTrackedFiles(session.projectDir),
    captureProjectWorktreeState(session.projectDir),
  ]);
  const endModelStreamPhase = startBuildTimelinePhase(session, 'model-stream', {
    isFollowUp,
    maxTurns: isFollowUp ? FOLLOW_UP_MAX_TURNS : FIRST_BUILD_MAX_TURNS,
  });

  try {
    const result = await processAgentEvents(loop, {
      session,
      run,
      sendAll,
      actionLog,
      onAction: touchAction,
    });
    if (result.fileCount === 0) {
      const shellChangedFiles = await findProjectWorktreeChanges(
        session.projectDir,
        worktreeBeforeTurn,
      );
      const restoredFiles = await findResolvedCatastrophicDamage(
        session.projectDir,
        damagedBeforeTurn,
      );
      if (shellChangedFiles.length > 0) {
        result.fileCount = shellChangedFiles.length;
        const restoredSet = new Set(restoredFiles);
        const restoredByShell = shellChangedFiles.filter((file) => restoredSet.has(file));
        const restoredDamage = restoredByShell.length > 0;
        log.warn('Counted shell-based project changes', {
          sessionId: session.sessionId,
          files: shellChangedFiles,
          restoredDamage,
        });
        sendAll('progress', {
          message: restoredDamage
            ? 'Restored the last working version of a damaged file'
            : 'Applied project changes from the build shell',
          data: restoredDamage ? 'git-shell-recovery' : 'shell-file-change',
        });
        if (run?.routingReceipt) {
          run.routingReceipt.deterministicRecovery = {
            reason: restoredDamage
              ? 'shell-restored-catastrophically-damaged-file'
              : 'shell-file-change',
            files: shellChangedFiles,
            at: Date.now(),
          };
        }
      }
    }
    finishBuildTimelinePhase(endModelStreamPhase, {
      success: result.doneEvent?.reason !== 'error' && result.doneEvent?.reason !== 'aborted',
      doneReason: result.doneEvent?.reason,
      fileCount: result.fileCount,
    });
    return result;
  } catch (streamErr) {
    log.error('Agent stream failed before completion', {
      sessionId: session.sessionId,
      model: session.model,
      error: streamErr.message,
      stack: streamErr.stack?.split('\n').slice(0, 3).join(' | '),
    });
    sendAll('error', {
      message: `Agent stream failed: ${streamErr.message}`,
      errorType: 'agent_stream_failed',
    });
    if (run) {
      run.verdict.lastBuildFailure = {
        reason: 'agent-stream-failed',
        hint: streamErr.message,
        at: Date.now(),
      };
    }
    finishBuildTimelinePhase(endModelStreamPhase, {
      success: false,
      error: streamErr.message,
    });
    return {
      fileCount: 0,
      doneEvent: { reason: 'error', error: streamErr.message },
      lastAgentMessage: null,
    };
  }
}

export async function retryZeroToolTurn({
  result,
  session,
  run = buildRunFor(session),
  sendAll,
  actionLog,
  conversation,
  abortController,
  provider,
  allTools,
  toolHandlers,
  touchAction,
  log,
  postEdit,
  isFollowUp,
  governor = null,
}, {
  restoreFiles = restoreCatastrophicallyTruncatedTrackedFiles,
  createRecoveryProvider = createProviderClient,
  createRecoveryLoop = createZeroToolRecoveryLoop,
  processRecoveryEvents = processAgentEvents,
  executeRecovery = executeZeroToolRecovery,
} = {}) {
  log.info('Zero-tool retry eligibility', {
    sessionId: session.sessionId,
    fileCount: result?.fileCount,
    doneReason: result?.doneEvent?.reason,
    aborted: abortController.signal.aborted,
    eligible: isRetryableZeroToolResult(result, {
      aborted: abortController.signal.aborted,
    }),
  });
  if (!isRetryableZeroToolResult(result, {
    aborted: abortController.signal.aborted,
  })) {
    return result;
  }

  const restoredFiles = await restoreFiles(session.projectDir);
  if (restoredFiles.length > 0) {
    log.warn('Recovered catastrophically truncated tracked files after zero-tool turn', {
      sessionId: session.sessionId,
      files: restoredFiles,
    });
    sendAll('progress', {
      message: 'Recovered the last working version of a damaged file',
      data: 'git-provenance-recovery',
    });
    if (run?.routingReceipt) {
      run.routingReceipt.deterministicRecovery = {
        reason: 'catastrophically-truncated-tracked-file',
        files: restoredFiles,
        at: Date.now(),
      };
    }
    return {
      ...result,
      fileCount: restoredFiles.length,
    };
  }

  const recovery = zeroToolRecoveryTarget(session);
  const escalated = recovery.model !== session.model || recovery.provider !== session.provider;
  log.warn('Zero-tool turn — retrying with source-only recovery', {
    sessionId: session.sessionId,
    model: session.model,
    recoveryModel: recovery.model,
  });
  sendAll('progress', {
    message: escalated
      ? 'The first edit attempt made no changes. Switching models to apply the requested edit…'
      : 'The first edit attempt made no changes. Applying the requested edit now…',
    data: 'zero-tool-recovery',
  });
  conversation.addMessage({
    role: 'user',
    content: zeroToolRecoveryDirective({ isFollowUp, scaffoldId: session.scaffoldId }),
  });

  const recoveryProvider = escalated
    ? createRecoveryProvider(recovery.provider, {
        onFallback: (fallback) => recordProviderFallback(
          session,
          { ...fallback, phase: 'zero-tool-recovery' },
          sendAll,
        ),
      })
    : provider;
  if (escalated && run?.routingReceipt) {
    run.routingReceipt.recoveryEscalation = {
      reason: 'qwen-zero-tool-turn',
      fromModel: session.model,
      toModel: recovery.model,
      at: Date.now(),
      status: 'selected',
      executedAt: null,
      completedAt: null,
      fileCount: null,
      doneReason: null,
    };
  }
  if (escalated) {
    log.warn('Escalating zero-tool recovery', {
      sessionId: session.sessionId,
      fromModel: session.model,
      toModel: recovery.model,
    });
  }

  const retryLoop = createRecoveryLoop({
    provider: recoveryProvider,
    session,
    run,
    providerId: recovery.provider,
    model: recovery.model,
    conversation,
    allTools,
    toolHandlers,
    abortController,
    // In-house tool parsers can return empty tool_calls when tool_choice is
    // forced. The hardened user directive is enough for those providers.
    required: shouldForceToolChoiceForZeroToolRetry(
      session.provider,
      result.doneEvent?.reason,
    ),
    postEdit,
    originalIsFollowUp: isFollowUp,
    governor,
    onActivity: touchAction,
  });
  const escalationReceipt = escalated
    ? run?.routingReceipt?.recoveryEscalation
    : null;
  const runRecovery = () => processRecoveryEvents(retryLoop, {
    session,
    run,
    sendAll,
    actionLog,
    onAction: touchAction,
  });
  const retry = escalationReceipt
    ? await executeRecovery({
      session,
      buildRun: run,
      receipt: escalationReceipt,
      model: recovery.model,
      signal: abortController.signal,
      run: runRecovery,
    })
    : await runRecovery();

  return {
    fileCount: result.fileCount + retry.fileCount,
    doneEvent: retry.doneEvent || result.doneEvent,
    lastAgentMessage: retry.lastAgentMessage || result.lastAgentMessage,
  };
}

/** Events from the post-done fix pass that may reach the workspace: file
 * updates keep the Files tab honest; progress, thinking and tool events would
 * flip a finished build back into its building state. */
function postDoneEventSink(sendAll) {
  return (type, payload) => {
    if (typeof type === 'string' && type.startsWith('file-')) sendAll(type, payload);
  };
}

async function hasBuildScript(projectDir) {
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(projectDir, 'package.json'), 'utf-8'));
    return Boolean(pkg?.scripts?.build);
  } catch {
    return false;
  }
}

/**
 * Independent review, scheduled for after `done` (advisoryReview.js). A FRESH
 * read-only reviewer tries to break the result and judges it against the
 * user's request; on PARTIAL/FAIL one bounded fix pass runs on the build
 * conversation, is verified with the scaffold's build or typecheck, and lands
 * as a single patch commit — or is reverted and reported as quality notes. It
 * is advisory: the deterministic browser QA stays the hard gate, and nothing
 * here delays the user's app or changes the bill.
 */
function scheduleReviewAfterDone({
  result, session, run, isFollowUp, sendAll, actionLog,
  conversation, abortController, provider, allTools, toolHandlers, postEdit,
}) {
  if (!shouldReviewAfterDone({
    result, isFollowUp, aborted: abortController.signal.aborted, projectDir: session.projectDir,
  })) {
    return;
  }
  const projectDir = session.projectDir;
  const filesChanged = Object.keys(run?.progress?.fileOps || {});
  scheduleAdvisoryReview(session, {
    review: ({ signal }) => runReviewSubagent({
      session,
      provider,
      projectRoot: projectDir,
      originalRequest: session.originalPrompt || '',
      filesChanged,
      signal,
    }),
    captureBaseline: () => captureCancellationRollbackBaseline(projectDir),
    restoreBaseline: (baseline) => restoreCancelledProjectWorktree(projectDir, baseline),
    captureTree: () => captureProjectWorktreeState(projectDir),
    findChanges: (before) => findProjectWorktreeChanges(projectDir, before),
    runFixLoop: async ({ issues, signal }) => {
      conversation.addMessage({
        role: 'user',
        content:
          `An independent review of your build found issues to fix:\n\n${issues}\n\n`
          + 'Fix the real problems above (ignore anything that\'s actually fine or out of scope), then stop. '
          + 'Make targeted edits; don\'t rewrite working code.',
      });
      const fixAbort = new AbortController();
      const onAbort = () => fixAbort.abort();
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        const fixLoop = createLoop({
          provider, session, run, conversation, allTools, toolHandlers,
          abortController: fixAbort,
          // A fresh supervisor with a follow-up budget: the build's governor
          // already spent its clock delivering the app.
          governor: createGovernor({
            enabled: isGovernorEnabled(session),
            sessionId: session.sessionId,
            session,
            allowPostWriteCompletion: true,
            wrapUp: resolveWrapUpPolicy({ isFollowUp: true, scaffoldId: session.scaffoldId }),
          }),
          isFollowUp: true,
          maxTurns: REVIEW_FIX_MAX_TURNS,
          postEdit,
          onActivity: null,
        });
        return await processAgentEvents(fixLoop, {
          session,
          run,
          sendAll: postDoneEventSink(sendAll),
          actionLog,
          onAction: () => {},
          emitTurnStartPlaceholder: false,
        });
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    },
    verify: async () => {
      try {
        if (shouldTypecheckLiveNextRepair(session)) {
          await runRepairTypecheck(projectDir);
        } else if (shouldRunPostRepairBuild(session) && await hasBuildScript(projectDir)) {
          await runRepairBuild(projectDir);
        }
        return { ok: true };
      } catch (err) {
        return { ok: false, error: String(err?.stderr || err?.stdout || err?.message || err).slice(-2000) };
      }
    },
    commit: (message) => gitCommit(projectDir, message),
  });
}

export async function runModelStreamWithWatchdogs({
  session,
  run = buildRunFor(session),
  isFollowUp,
  conversation,
  actionLog,
  sendAll,
  abortController,
  deadline,
  provider,
  allTools,
  toolHandlers,
  governor,
  log,
}) {
  // The build deadline (agent/buildDeadline.js) owns the idle rule; model and
  // tool activity feed it, and it is released before any salvage or QA pass.
  const touchAction = () => deadline.touch();
  const releaseIdleWatch = deadline.watchIdle();
  const buildHeartbeat = startBuildHeartbeat({
    run,
    sendAll,
    getLastActionTime: () => deadline.lastActivityAt,
  });

  // Diagnostics injection (Phase 2.2): after each assistant turn that
  // successfully edits files, run `tsc --noEmit` once against the completed
  // edit batch and feed the top errors back as a system reminder. On
  // by default as of 2026-05-08 — controlled A/B (see
  // docs/benchmarks/2026-05-08-diagnostics-injection-AB-controlled.md)
  // showed -21% tool calls / -21% output tokens / flat cost / no
  // reliability hit on react scaffolds. Set
  // FEATURE_DIAGNOSTICS_INJECTION=false to disable. Single consumer
  // per build; the retry loop shares it so concurrent tsc runs
  // don't pile up.
  const postEdit = flag('FEATURE_DIAGNOSTICS_INJECTION', true) && session.projectDir
    ? createSourceDiagnosticsConsumer({
        projectRoot: session.projectDir,
        scaffoldId: session.scaffoldId,
        livePreviewRootReminder: !isFollowUp,
        signal: abortController.signal,
      })
    : null;

  try {
    const loop = createLoop({
      provider,
      session,
      run,
      conversation,
      allTools,
      toolHandlers,
      abortController,
      isFollowUp,
      governor,
      postEdit,
      onActivity: touchAction,
    });
    const primaryResult = await runPrimaryLoop({
      loop,
      session,
      run,
      sendAll,
      actionLog,
      isFollowUp,
      touchAction,
      log,
    });
    const afterRetry = await retryZeroToolTurn({
      result: primaryResult,
      session,
      run,
      sendAll,
      actionLog,
      conversation,
      abortController,
      provider,
      allTools,
      toolHandlers,
      touchAction,
      log,
      postEdit,
      isFollowUp,
      governor,
    });
    // The independent review runs after `done` as advice, never on the path
    // between the model's last edit and the user's app.
    scheduleReviewAfterDone({
      result: afterRetry,
      session,
      run,
      isFollowUp,
      sendAll,
      actionLog,
      conversation,
      abortController,
      provider,
      allTools,
      toolHandlers,
      postEdit,
    });
    return afterRetry;
  } finally {
    clearInterval(buildHeartbeat);
    releaseIdleWatch();
  }
}

export function emitGovernorSummary({ governor, session, run = buildRunFor(session), doneEvent, sendAll, log }) {
  try {
    const summary = {
      ...governor.summary(),
      // Whether the prompt carried the scaffold conventions (in-house tier),
      // so repair reasons and nudges can be compared with and without them.
      conventionsInjected: typeof session?.promptConventionsInjected === 'boolean' ? session.promptConventionsInjected : null,
    };
    if (run) {
      run.governorSummary = {
        doneReason: doneEvent?.reason || null,
        ...summary,
      };
    }
    log.info('Governor summary', {
      sessionId: session.sessionId,
      doneReason: doneEvent?.reason,
      ...summary,
    });
    sendAll('build-governor-summary', summary);
  } catch (err) {
    log.warn('Governor summary failed', { error: err.message });
  }
}
