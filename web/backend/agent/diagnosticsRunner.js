/**
 * Diagnostics runners — postEdit-hook consumers that run language
 * checkers after successful edits and feed errors back to the agent
 * as system reminders for the next turn.
 *
 * Phase 2.2 (the codebase-cli/v2 distinctive contribution): tighten
 * the agent's edit→verify loop by surfacing tsc/eslint output
 * automatically instead of waiting for the model to remember to
 * verify on its own.
 *
 * Each factory returns a function compatible with agentLoop's
 * `postEdit` signature: `async ({ tool, paths, success, session })
 * → string | null`. A non-empty string return is injected as a
 * <system-reminder> on the next turn.
 *
 * JavaScript syntax checks and tsc are wired into the primary and
 * repair loops behind FEATURE_DIAGNOSTICS_INJECTION.
 */

import path from 'path';
import os from 'os';
import { promises as fs, mkdtempSync } from 'fs';
import { spawn } from 'child_process';
import { createRequire } from 'module';
import { createLogger } from '../lib/logger.js';
import { getScaffold } from '../services/scaffoldRegistry.js';
import { isUntouchedStarter } from './starterFiles.js';

const log = createLogger('DiagnosticsRunner');

const TS_FILE_RX = /\.(?:ts|tsx|cts|mts)$/i;
const JS_FILE_RX = /\.(?:js|mjs|cjs)$/i;
const REACT_ROOT_PATH = 'src/App.tsx';

// Diagnostics run on the HOST inside an agent-writable project directory.
// Anything resolved from the project (node_modules/.bin, npx) is attacker
// controlled, and the backend env carries production secrets. Children get
// the backend's own compiler by absolute path and an allowlisted env only.
const SYSTEM_PATH_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
const backendRequire = createRequire(import.meta.url);
let diagnosticsHome = null;

/** Absolute path to the backend package's pinned TypeScript CLI entry. */
export function resolveBackendTscEntry() {
  const pkgJson = backendRequire.resolve('typescript/package.json');
  return path.join(path.dirname(pkgJson), 'lib', 'tsc.js');
}

function getDiagnosticsHome() {
  if (!diagnosticsHome) {
    diagnosticsHome = mkdtempSync(path.join(os.tmpdir(), 'codebase-diagnostics-home-'));
  }
  return diagnosticsHome;
}

/**
 * Explicit allowlist env for host-side diagnostics children. Nothing from
 * the backend env is copied except a sane locale; PATH is system dirs only.
 */
export function buildDiagnosticsChildEnv(sourceEnv = process.env) {
  const env = {
    PATH: SYSTEM_PATH_DIRS.join(path.delimiter),
    HOME: getDiagnosticsHome(),
    TMPDIR: os.tmpdir(),
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    LANG: 'C.UTF-8',
  };
  if (typeof sourceEnv?.LANG === 'string' && /^[A-Za-z_.@0-9-]+$/.test(sourceEnv.LANG)) {
    env.LANG = sourceEnv.LANG;
  }
  return env;
}

function killChildTree(child) {
  if (child?.pid) {
    try { process.kill(-child.pid, 'SIGKILL'); return; } catch { /* not a group leader */ }
  }
  try { child?.kill('SIGKILL'); } catch { /* already dead */ }
}

/**
 * The scaffold's starter fingerprint decides; the copy match only serves
 * projects created before fingerprints existed.
 * @param {string} projectRoot @param {string} source
 */
async function isUntouchedReactStarter(projectRoot, source) {
  const fingerprinted = await isUntouchedStarter(projectRoot, REACT_ROOT_PATH);
  if (fingerprinted !== null) return fingerprinted;
  return (
    source.includes('const APP_NAME = "Starter"')
    && source.includes('<Checklist />')
  );
}

/**
 * Build a postEdit consumer that immediately checks edited JavaScript
 * files with Node's parser. This catches malformed delimiters, duplicate
 * declarations, and accidental TypeScript syntax before the agent reaches
 * the final build gate.
 */
export function createJavaScriptSyntaxDiagnosticsConsumer({
  projectRoot,
  maxOutputBytes = 2048,
  timeoutMs = 10_000,
  signal,
  spawnImpl = spawn,
} = {}) {
  if (!projectRoot) {
    throw new Error('createJavaScriptSyntaxDiagnosticsConsumer: projectRoot is required');
  }

  const resolvedRoot = path.resolve(projectRoot);

  return async function javaScriptSyntaxPostEdit({ tool, paths, success }) {
    if (signal?.aborted || success === false) return null;
    if (!Array.isArray(paths) || paths.length === 0) return null;

    const candidates = [...new Set(paths)]
      .filter((filePath) => typeof filePath === 'string' && JS_FILE_RX.test(filePath))
      .map((filePath) => path.resolve(resolvedRoot, filePath))
      .filter((filePath) => filePath === resolvedRoot || filePath.startsWith(`${resolvedRoot}${path.sep}`));
    if (candidates.length === 0) return null;

    const failures = [];
    for (const filePath of candidates) {
      try {
        const stat = await fs.stat(filePath);
        if (!stat.isFile()) continue;
      } catch {
        continue;
      }

      try {
        const result = await runNodeSyntaxCheck({
          filePath,
          projectRoot: resolvedRoot,
          timeoutMs,
          signal,
          spawnImpl,
        });
        if (result.timedOut) {
          failures.push(`${path.relative(resolvedRoot, filePath)}: syntax check timed out`);
        } else if (result.exitCode !== 0) {
          const detail = (result.stderr || result.stdout || 'syntax check failed')
            .trim()
            .slice(0, 800);
          failures.push(`${path.relative(resolvedRoot, filePath)}:\n${detail}`);
        }
      } catch (err) {
        if (err?.name === 'AbortError') return null;
        log.warn('JavaScript syntax check failed to run', {
          tool,
          filePath,
          error: err?.message || String(err),
        });
      }
    }

    if (failures.length === 0) return null;
    const header = `[Diagnostics] JavaScript syntax check failed for ${failures.length} edited file${failures.length === 1 ? '' : 's'}. Fix the syntax in your next edit before claiming the build is done:`;
    let reminder = `${header}\n${failures.map((failure) => `- ${failure}`).join('\n')}`;
    if (Buffer.byteLength(reminder, 'utf8') > maxOutputBytes) {
      reminder = reminder.slice(0, maxOutputBytes - 3) + '...';
    }
    return reminder;
  };
}

/**
 * Nudge an initial React build at the first useful decision point: support
 * source has landed, but the live preview still renders the known starter.
 * This is deliberately advisory and one-shot. It does not reject edits,
 * extend the model budget, or participate in final validation.
 */
export function createLivePreviewRootReminder({ projectRoot, scaffoldId } = {}) {
  if (!projectRoot) {
    throw new Error('createLivePreviewRootReminder: projectRoot is required');
  }

  const resolvedRoot = path.resolve(projectRoot);
  // Only a React (Vite) scaffold ships the starter this reminder recognises.
  const isReactVite = getScaffold(scaffoldId)?.manifest.framework === 'react-vite';
  let reminderSent = false;

  return async function livePreviewRootPostEdit({ paths, success, editBatch } = {}) {
    if (reminderSent || success === false || !isReactVite) return null;
    if (editBatch && !editBatch.isLast) return null;

    const completedPaths = editBatch?.paths ?? paths;
    if (!Array.isArray(completedPaths)) return null;
    const changedSource = completedPaths.some((filePath) =>
      typeof filePath === 'string'
      && filePath.startsWith('src/'));
    if (!changedSource) return null;

    let rootSource;
    try {
      rootSource = await fs.readFile(path.join(resolvedRoot, REACT_ROOT_PATH), 'utf8');
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      throw err;
    }
    if (!(await isUntouchedReactStarter(resolvedRoot, rootSource))) return null;

    reminderSent = true;
    return '[Live preview] A source edit landed, but src/App.tsx still renders the default React starter. In your next edit, replace src/App.tsx with a small compiling shell for the requested product using only imports that exist now. Then continue the remaining modules. This is a progress reminder, not final validation.';
  };
}

/**
 * Compose fast JavaScript parsing with project-wide TypeScript checks.
 */
export function createSourceDiagnosticsConsumer(options = {}) {
  const javascript = createJavaScriptSyntaxDiagnosticsConsumer(options);
  const typescript = createTscDiagnosticsConsumer(options);
  const livePreviewRoot = options.livePreviewRootReminder
    ? createLivePreviewRootReminder(options)
    : null;

  return async function sourceDiagnosticsPostEdit(payload) {
    if (payload?.editBatch && !payload.editBatch.isLast) return null;
    const completedBatchPayload = payload?.editBatch
      ? { ...payload, paths: payload.editBatch.paths }
      : payload;
    const javascriptReminder = await javascript(completedBatchPayload);
    const typescriptReminder = await typescript(completedBatchPayload);
    const livePreviewReminder = livePreviewRoot
      ? await livePreviewRoot(completedBatchPayload)
      : null;
    const reminders = [livePreviewReminder, javascriptReminder, typescriptReminder].filter(Boolean);
    return reminders.length > 0 ? reminders.join('\n\n') : null;
  };
}

/**
 * @typedef {object} TscConsumerOptions
 * @property {string} projectRoot         - Absolute path; tsc runs with this as cwd.
 * @property {number} [maxErrors=5]       - Cap injected error lines.
 * @property {number} [maxOutputBytes=2048] - Cap formatted reminder size.
 * @property {number} [timeoutMs=30_000]  - Hard cap on tsc runtime per call.
 * @property {AbortSignal} [signal]       - External cancellation.
 * @property {Function} [spawnImpl]     - child_process.spawn override (tests).
 */

/**
 * Build a postEdit consumer that runs `tsc --noEmit` after edits to
 * .ts/.tsx files and returns the top errors as a system-reminder
 * string. Skips when:
 *   - no edited paths look like TypeScript
 *   - the project has no tsconfig.json (not a TS project)
 *   - another tsc run for this consumer is already in flight (avoids
 *     piling up serial runs during a multi-edit cycle; the next call
 *     after the in-flight run completes will pick up any new edits)
 *
 * @param {TscConsumerOptions} opts
 * @returns {(payload: { tool: string, paths: string[], success: boolean, session?: any }) => Promise<string|null>}
 */
export function createTscDiagnosticsConsumer({
  projectRoot,
  maxErrors = 5,
  maxOutputBytes = 2048,
  timeoutMs = 30_000,
  signal,
  spawnImpl = spawn,
} = {}) {
  if (!projectRoot) {
    throw new Error('createTscDiagnosticsConsumer: projectRoot is required');
  }
  let inFlight = null;
  // Baseline error set captured on first invocation. Errors present in
  // baseline are pre-existing (scaffold-shipped, user-supplied codebase
  // warts, etc.) and not the model's responsibility — they're filtered
  // out before reminders are built. See
  // docs/benchmarks/2026-05-09-diagnostics-phantom-errors.md for the
  // motivating incident: scaffold-react shipped two TS errors that
  // every postEdit was blaming on the model.
  let baselineErrors = null;

  return async function tscPostEdit({ tool, paths }) {
    if (signal?.aborted) return null;
    if (!Array.isArray(paths) || paths.length === 0) return null;
    if (!paths.some((p) => typeof p === 'string' && TS_FILE_RX.test(p))) return null;

    if (inFlight) {
      log.debug('tsc diagnostics already in flight — skipping', { tool, paths });
      return null;
    }

    const tsconfigPath = path.join(projectRoot, 'tsconfig.json');
    try {
      await fs.access(tsconfigPath);
    } catch {
      return null;
    }

    const tscStartedAt = Date.now();
    inFlight = runTsc({ projectRoot, timeoutMs, signal, spawnImpl })
      .catch((err) => {
        log.warn('tsc invocation failed — skipping diagnostics for this call', {
          tool,
          error: err?.message || String(err),
        });
        return { stdout: '', stderr: '', exitCode: -1 };
      });

    let result;
    try {
      result = await inFlight;
    } finally {
      inFlight = null;
    }

    const allErrorLines = parseTscErrorLines(result);

    if (baselineErrors === null) {
      baselineErrors = new Set(allErrorLines);
      log.info('tsc diagnostics baseline captured', {
        tool,
        pathCount: paths.length,
        tscExitCode: result.exitCode,
        tscDurationMs: Date.now() - tscStartedAt,
        baselineErrorCount: baselineErrors.size,
      });
      return null;
    }

    const newErrors = allErrorLines.filter((e) => !baselineErrors.has(e));
    const reminder = buildReminderForNewErrors(result, newErrors, {
      maxErrors,
      maxOutputBytes,
    });

    log.info('tsc diagnostics fired', {
      tool,
      pathCount: paths.length,
      tscExitCode: result.exitCode,
      tscDurationMs: Date.now() - tscStartedAt,
      reminderInjected: reminder !== null,
      reminderChars: reminder ? reminder.length : 0,
      totalErrors: allErrorLines.length,
      baselineErrors: baselineErrors.size,
      newErrors: newErrors.length,
    });

    return reminder;
  };
}

function runNodeSyntaxCheck({ filePath, projectRoot, timeoutMs, signal, spawnImpl = spawn }) {
  return runIsolatedNode({
    args: ['--check', filePath],
    projectRoot,
    timeoutMs,
    signal,
    spawnImpl,
  });
}

/**
 * Spawn tsc --noEmit and capture stdout/stderr/exitCode. Resolves
 * regardless of exit code — non-zero is the expected case when the
 * project has type errors. Always the backend's pinned compiler, run
 * by the backend's node binary — never npx or a project-local tsc.
 */
function runTsc({ projectRoot, timeoutMs, signal, spawnImpl = spawn }) {
  return runIsolatedNode({
    args: [resolveBackendTscEntry(), '--noEmit'],
    projectRoot,
    timeoutMs,
    signal,
    spawnImpl,
  });
}

function runIsolatedNode({ args, projectRoot, timeoutMs, signal, spawnImpl }) {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(process.execPath, args, {
      cwd: projectRoot,
      env: buildDiagnosticsChildEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;

    const timer = setTimeout(() => {
      timedOut = true;
      killChildTree(child);
    }, timeoutMs);

    const onAbort = () => {
      aborted = true;
      killChildTree(child);
    };
    if (signal) {
      if (signal.aborted) {
        clearTimeout(timer);
        killChildTree(child);
        return reject(new DOMException('aborted', 'AbortError'));
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    child.stdout.on('data', (buf) => { stdout += buf.toString(); });
    child.stderr.on('data', (buf) => { stderr += buf.toString(); });
    child.on('error', (err) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (aborted) return reject(new DOMException('aborted', 'AbortError'));
      resolve({ stdout, stderr, exitCode: code ?? -1, timedOut });
    });
  });
}

/**
 * Pull the standard `path(L,C): error TSnnnn: msg` lines out of a tsc
 * run's stdio. Drops the "Found N errors in M files" footer and any
 * non-error noise.
 *
 * Returns an empty array on a clean run, a timed-out run, or when
 * stdio is empty. Exported for unit testing — pure.
 *
 * @param {{stdout?:string, stderr?:string, exitCode:number, timedOut?:boolean}|null} run
 * @returns {string[]}
 */
export function parseTscErrorLines(run) {
  if (!run || run.timedOut) return [];
  if (run.exitCode === 0) return [];
  const combined = `${run.stdout || ''}\n${run.stderr || ''}`;
  return combined
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /\berror\s+TS\d+:/i.test(l));
}

/**
 * Take an already-filtered list of error lines and format them into the
 * standard "[Diagnostics] tsc --noEmit reports N errors..." reminder
 * body. Returns null on an empty list. Exported for unit testing.
 *
 * @param {string[]} errorLines
 * @param {{maxErrors?:number, maxOutputBytes?:number}} opts
 * @returns {string|null}
 */
export function formatErrorLinesAsReminder(
  errorLines,
  { maxErrors = 5, maxOutputBytes = 2048 } = {},
) {
  if (!Array.isArray(errorLines) || errorLines.length === 0) return null;
  const top = errorLines.slice(0, Math.max(1, maxErrors));
  const more = errorLines.length > top.length
    ? `\n…and ${errorLines.length - top.length} more.`
    : '';
  const header = `[Diagnostics] tsc --noEmit reports ${errorLines.length} error${errorLines.length === 1 ? '' : 's'}. Fix these in your next edit before claiming the build is done:`;
  let body = `${header}\n${top.map((l) => `- ${l}`).join('\n')}${more}`;
  if (Buffer.byteLength(body, 'utf8') > maxOutputBytes) {
    body = body.slice(0, maxOutputBytes - 3) + '...';
  }
  return body;
}

/**
 * Compose the per-call reminder for the consumer's new-errors-only
 * path. Handles the timeout and "non-zero exit but no parseable lines"
 * surfaces explicitly so the model still gets told something useful
 * when tsc itself is unhappy. Returns null when the only errors are
 * pre-existing (filtered by the caller) or there are simply none.
 *
 * @param {{exitCode:number, stderr?:string, timedOut?:boolean}} run
 * @param {string[]} newErrorLines  - already filtered against baseline
 * @param {{maxErrors:number, maxOutputBytes:number}} opts
 * @returns {string|null}
 */
function buildReminderForNewErrors(run, newErrorLines, opts) {
  if (run.timedOut) {
    return `[Diagnostics] tsc --noEmit timed out before completing. Consider running it manually if the build is unstable.`;
  }
  return formatErrorLinesAsReminder(newErrorLines, opts);
}

/**
 * Legacy entrypoint: convert a tsc run to a reminder string without
 * any baseline filtering. Equivalent to "every error is the model's
 * fault" — used by tests of the formatter and by anything that needs
 * the unfiltered behaviour.
 *
 * Returns null when there's nothing actionable.
 *
 * @param {{stdout?:string, stderr?:string, exitCode:number, timedOut?:boolean}|null} run
 * @param {{maxErrors?:number, maxOutputBytes?:number}} opts
 * @returns {string|null}
 */
export function formatTscReminder(run, { maxErrors = 5, maxOutputBytes = 2048 } = {}) {
  if (!run) return null;
  if (run.timedOut) {
    return `[Diagnostics] tsc --noEmit timed out before completing. Consider running it manually if the build is unstable.`;
  }
  if (run.exitCode === 0) return null;

  const errorLines = parseTscErrorLines(run);
  if (errorLines.length === 0) {
    return `[Diagnostics] tsc --noEmit exited ${run.exitCode} but produced no parseable error lines. Last stderr: ${(run.stderr || '').trim().slice(0, 300) || '(empty)'}`;
  }
  return formatErrorLinesAsReminder(errorLines, { maxErrors, maxOutputBytes });
}
