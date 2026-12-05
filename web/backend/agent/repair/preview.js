/**
 * Preview lifecycle during QA: browser smoke with transient-infrastructure
 * retries, controlled restarts of the live framework preview server, and
 * restoring the preview after a rollback.
 */
import path from 'path';
import { promises as fs } from 'fs';
import { createLogger } from '../../lib/logger.js';
import { sanitizeBuildOutput } from '../promptSanitizer.js';
import { smokePreviewInBrowser } from '../previewSmokeTest.js';
import { ensurePreviewRunning, startServer, stopServer } from '../../services/processManager.js';
import { loadScaffoldManifest } from '../scaffoldManifest.js';
import { effectiveProjectType, runRepairBuild, shouldTypecheckLiveNextRepair } from './checks.js';
import { projectTypeForScaffold } from '../../services/projectService.js';
import { buildRunFor } from '../buildRun.js';

const log = createLogger('BuildRepairLoop');

const PREVIEW_INFRA_RETRY_DELAYS_MS = [1_500, 3_000];

/**
 * Next dev can briefly serve HTML from the old HMR graph while the client has
 * already loaded the new graph. A clean reload settles that race. Only React's
 * hydration signatures qualify; every other runtime error is the app's own.
 */
export function isTransientHydrationMismatch(smoke) {
  return smoke?.reason === 'browser-runtime-error'
    && /(?:Hydration failed because the server rendered text didn't match|A tree hydrated but some attributes)/i
      .test(String(smoke?.evidence || ''));
}

export function isLocalPreviewNavigationAbort(smoke) {
  return smoke?.reason === 'browser-smoke-failed'
    && /page\.goto:\s+net::ERR_ABORTED\b/i.test(String(smoke?.evidence || ''))
    && /https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/preview\//i.test(String(smoke?.evidence || ''));
}

export function isTransientPreviewInfraFailure(smoke) {
  if (smoke?.reason === 'browser-smoke-timeout') return true;
  if (isTransientHydrationMismatch(smoke)) return true;
  if (isLocalPreviewNavigationAbort(smoke)) return true;
  if (
    smoke?.reason === 'browser-smoke-failed'
    && /page\.goto: Timeout \d+ms exceeded/i.test(String(smoke?.evidence || ''))
    && /navigating to "http:\/\/127\.0\.0\.1:\d+\/preview\//i.test(String(smoke?.evidence || ''))
  ) {
    return true;
  }
  if (!['browser-resource-error', 'browser-route-error'].includes(smoke?.reason)) {
    return false;
  }
  const lines = String(smoke?.evidence || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 && lines.every((line) => /^(502|503|504)\s/.test(line));
}

export function previewInfraRetryDelaysFor(smoke) {
  return smoke?.reason === 'browser-smoke-timeout' || isTransientHydrationMismatch(smoke)
    ? PREVIEW_INFRA_RETRY_DELAYS_MS.slice(0, 1)
    : PREVIEW_INFRA_RETRY_DELAYS_MS;
}

export function shouldRestartPreviewForRouteFailure({
  smoke,
  projectType,
  devServerPort,
  scaffoldId,
  repairAttempt = 0,
}) {
  // A cold Next preview can still be joining the background baseline start.
  // Await that trusted in-flight start even before the session has learned its
  // port; spending a model repair on a process lifecycle race cannot help.
  if (projectType === 'nextjs' && isLocalPreviewNavigationAbort(smoke)) return true;
  if (!devServerPort) return false;
  const evidence = String(smoke?.evidence || '').trim();
  if (projectType === 'nextjs') {
    if (
      smoke?.reason === 'browser-content-error'
      && /^blank or nearly empty route at http:\/\/(?:127\.0\.0\.1|localhost):\d+\/preview\//i.test(evidence)
    ) {
      return true;
    }
    if (
      smoke?.reason === 'browser-route-error'
      && /^(?:404|500)\s+document\s+http:\/\/(?:127\.0\.0\.1|localhost):\d+\/preview\/[^/]+\/?$/i.test(evidence)
    ) {
      return true;
    }
    if (smoke?.reason !== 'browser-resource-error') return false;
    const lines = evidence.split('\n').map((line) => line.trim()).filter(Boolean);
    return lines.length > 0 && lines.every(
      (line) => /^404\s+(?:script|stylesheet)\s+\S*\/_next\/static\//.test(line),
    );
  }
  if (projectType !== 'built-frontend' || smoke?.reason !== 'browser-resource-error') return false;
  const lines = evidence.split('\n').map((line) => line.trim()).filter(Boolean);
  return lines.length > 0 && lines.every(
    (line) => /^(?:502|503|504)\s+(?:script|stylesheet)\s+\S*\/node_modules\/\.vite\/deps\//.test(line),
  );
}

/**
 * The one browser-smoke retry policy. Every caller that smokes a preview goes
 * through here, so slow infrastructure gets the same bounded second chance
 * everywhere and nowhere gets a third. A verdict that survives its retries is
 * returned as the browser saw it: a timeout is a failure even when some routes
 * audited clean first, because an app the browser could not finish loading is
 * not a verified app.
 */
export async function smokePreviewWithInfraRetry(options) {
  const { _smokeFn = smokePreviewInBrowser, _sleepFn, ...smokeOptions } = options;
  const sleep = _sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  // Indexing the delay table by the TOTAL attempt count silently skipped
  // remaining retries when failure kinds mixed — a 502 followed by a timeout
  // looked up delays[1] in the timeout's single-entry table and gave up
  // (audit T1.4b). Each kind now consumes its own delay sequence, with the
  // original total ceiling preserved.
  const kindAttempts = new Map();
  let smoke;
  for (let total = 0; total <= PREVIEW_INFRA_RETRY_DELAYS_MS.length; total += 1) {
    smoke = await _smokeFn(smokeOptions);
    if (!isTransientPreviewInfraFailure(smoke)) return smoke;
    // A navigation abort usually means the live framework process changed or
    // died while Playwright was loading. Let the controlled restart path own
    // its single retry instead of spending delay-only retries first.
    if (isLocalPreviewNavigationAbort(smoke)) return smoke;
    const kind = smoke?.reason === 'browser-smoke-timeout'
      ? 'timeout'
      : isTransientHydrationMismatch(smoke) ? 'hydration' : 'infra';
    const kindAttempt = kindAttempts.get(kind) || 0;
    kindAttempts.set(kind, kindAttempt + 1);
    const delayMs = previewInfraRetryDelaysFor(smoke)[kindAttempt];
    if (!delayMs) return smoke;
    log.warn('Preview smoke hit transient infrastructure errors; retrying', {
      attempt: total + 1,
      delayMs,
      reason: smoke.reason,
      evidence: smoke.evidence,
    });
    await sleep(delayMs);
  }
  return smoke;
}

export function shouldRefreshLiveNextPreview(session = {}, run = buildRunFor(session)) {
  return shouldTypecheckLiveNextRepair(session) && run?.harnessMode !== true;
}

export function shouldRefreshLiveStaticPreview(session = {}, projectType = effectiveProjectType(session), run = buildRunFor(session)) {
  return run?.harnessMode !== true
    && (projectType === 'static' || projectTypeForScaffold(session.scaffoldId) === 'static');
}

export async function restartLivePreviewServer({
  session,
  projectDir,
  ensure = ensurePreviewRunning,
} = {}) {
  if (!session.devServerPort) {
    const ready = await ensure({
      projectId: session.projectId,
      projectDir,
      scaffoldId: session.scaffoldId,
    });
    if (!ready?.ok || !ready.port) {
      throw new Error(`Preview start did not become ready: ${ready?.reason || ready?.error || 'unknown error'}`);
    }
    session.devServerPort = ready.port;
    return ready.port;
  }
  const manifest = session.scaffoldId
    ? await loadScaffoldManifest(session.scaffoldId)
    : null;
  await stopServer(session.projectId);
  const restartedPort = await startServer(
    session.projectId,
    projectDir,
    session.devServerPort,
    { manifest },
  );
  session.devServerPort = restartedPort || session.devServerPort;
  return session.devServerPort;
}

export async function retrySmokeAfterControlledPreviewRestart({
  smoke,
  session,
  projectDir,
  projectType,
  repairAttempt = 0,
  smokeOptions,
  restart = restartLivePreviewServer,
  smokeFn = smokePreviewWithInfraRetry,
  throwIfAborted = () => {},
} = {}) {
  if (!shouldRestartPreviewForRouteFailure({
    smoke,
    projectType,
    devServerPort: session?.devServerPort,
    scaffoldId: session?.scaffoldId,
    repairAttempt,
  })) {
    return { smoke, restarted: false };
  }
  let retriedSmoke;
  try {
    await restart({ session, projectDir });
    retriedSmoke = await smokeFn(smokeOptions);
  } catch (restartError) {
    // The restart or smoke operation may have thrown because the build was
    // cancelled. Re-check cancellation before converting the exception into
    // an infrastructure result.
    throwIfAborted();
    return {
      smoke: {
        ok: false,
        reason: 'preview-server-restart-failed',
        evidence: String(restartError?.message || restartError).slice(-2500),
      },
      restarted: false,
      restartError,
    };
  }
  // Build cancellation is control flow, not a preview infrastructure error.
  // Keep it outside the restart handler so callers receive the original abort.
  throwIfAborted();
  return { smoke: retriedSmoke, restarted: true };
}

export function shouldRebuildStaticOutputAfterRollback(session = {}) {
  const projectType = effectiveProjectType(session);
  return projectType === 'built-frontend'
    || projectType === 'fullstack';
}

async function rebuildStaticOutputAfterRollback({ session, run = buildRunFor(session), projectDir, sendAll }) {
  const verdict = run?.verdict ?? null;
  if (!shouldRebuildStaticOutputAfterRollback(session)) return null;
  try {
    const pkgPath = path.join(projectDir, 'package.json');
    const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf-8'));
    if (!pkg.scripts?.build) return null;
    sendAll?.('progress', {
      message: 'Rebuilding preview output after rollback...',
      data: 'rollback-rebuild',
    });
    await runRepairBuild(projectDir);
    if (verdict) verdict.lastBuildError = null;
    return { ok: true };
  } catch (err) {
    const error = sanitizeBuildOutput(
      (err?.stderr || err?.stdout || err?.message || String(err)).slice(-2500),
    );
    if (verdict) verdict.lastBuildError = error;
    log.warn('Rollback preview output rebuild failed', {
      sessionId: session?.sessionId,
      error,
    });
    return { ok: false, error };
  }
}

export async function restorePreviewAfterRollback({
  session,
  run = buildRunFor(session),
  projectDir,
  sendAll,
  restart = restartLivePreviewServer,
  rebuild = rebuildStaticOutputAfterRollback,
} = {}) {
  if (shouldRebuildStaticOutputAfterRollback(session)) {
    return rebuild({ session, run, projectDir, sendAll });
  }
  if (!shouldRefreshLiveNextPreview(session)) return null;
  sendAll?.('progress', {
    message: 'Restarting the restored Next.js preview...',
    data: 'rollback-preview-restart',
  });
  try {
    await restart({ session, projectDir });
    return { ok: true, restarted: true };
  } catch (err) {
    const error = sanitizeBuildOutput(
      String(err?.message || err).slice(-2500),
    );
    log.warn('Rollback Next preview restart failed', {
      sessionId: session?.sessionId,
      error,
    });
    return { ok: false, restarted: false, error };
  }
}
