import path from 'path';
import { promises as fs } from 'fs';
import { spawn } from 'child_process';

import { captureError } from '../../lib/sentry.js';
import { buildProject } from '../../services/buildSandbox.js';
import { validate as validateBuild } from '../../codex/buildValidator.js';
import { gitCommit } from '../buildHelpers.js';
import { finalizePreviewStatePayload } from '../previewStatePayload.js';
import { sanitizeBuildOutput } from '../promptSanitizer.js';
import { loadProjectManifest } from '../scaffoldManifest.js';
import { buildRunFor } from '../buildRun.js';

/**
 * Bundle the finished tree and write its serving shape. This phase is the
 * static gate only — build (or typecheck) plus the filesystem validator. The
 * browser smoke belongs to the repair loop, which audits this same tree
 * seconds later; running it here too doubled the slowest step on every build.
 *
 * Returns `{ buildResult?, validation?, skipped? }`; `validation` is the
 * static validator's verdict when one was produced, so the caller can announce
 * the preview before the browser pass starts.
 */

export async function runPostBuildBundler({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  sendAll,
  log,
  startBuildTimelinePhase,
  finishBuildTimelinePhase,
  setPreviewState,
  buildProjectFn = buildProject,
  validateBuildFn = validateBuild,
  gitCommitFn = gitCommit,
  captureErrorFn = captureError,
  sanitizeBuildOutputFn = sanitizeBuildOutput,
}) {
  const pkgPath = path.join(projectDir, 'package.json');
  const pkgExists = await fileExists(pkgPath);
  if (!pkgExists) {
    if (session.projectType === 'built-frontend') {
      session.projectType = 'static';
      log.info('Project type downgraded to static (no package.json)', { sessionId: session.sessionId });
    }
    return { skipped: 'no-package' };
  }

  const pkg = JSON.parse(await fs.readFile(pkgPath, 'utf-8'));
  const hasBuildScript = !!pkg.scripts?.build;

  if (hasBuildScript && session.projectType === 'static') {
    session.projectType = 'built-frontend';
    log.info('Project type upgraded to built-frontend (bundler detected)', { sessionId: session.sessionId });
  } else if (!hasBuildScript && session.projectType === 'built-frontend') {
    session.projectType = 'static';
    log.info('Project type downgraded to static (no build script)', { sessionId: session.sessionId });
  }

  if (!hasBuildScript) {
    // Static project (no `npm run build`) — files in projectDir/ are
    // served as-is by the /preview/:projectId route. If index.html
    // exists, the preview is renderable; sync that to Convex so the
    // workspace flips from "Building your app" to the iframe. Without
    // this write, scaffold-vanilla previews stay stuck forever even
    // though the URL serves a fully working page.
    let validation = null;
    try {
      const indexPath = path.join(projectDir, 'index.html');
      if (await fileExists(indexPath)) {
        validation = { ok: true, entry: 'index.html', baseDir: '' };
        const previewState = finalizePreviewStatePayload({
          validation,
          currentBuildId,
          now: Date.now(),
        });
        const wrote = await setPreviewState({ projectId, previewState });
        log.info('Static project previewState synced', {
          sessionId: session.sessionId,
          projectId,
          // Surface false when the Convex mutation silently rejected the
          // payload (validator mismatch, missing field, etc). Without
          // this the "synced" log was misleading — it always printed.
          convexAcked: wrote !== false,
        });
      } else {
        log.warn('Static project has no index.html, leaving previewState alone', {
          sessionId: session.sessionId,
          projectId,
        });
      }
    } catch (err) {
      log.warn('static previewState sync failed', { error: err.message, projectId });
    }
    return { skipped: 'no-build-script', validation };
  }

  const manifest = await loadProjectManifest(projectDir);
  const isProxyPreview = manifest?.previewMode === 'proxy' || session.projectType === 'nextjs';

  let buildResult;
  if (isProxyPreview && session.devServerPort) {
    // Proxy-mode (Next dev) preview: the live preview IS the running dev server,
    // and browser QA runs against it below. A full `next build` here would cost
    // ~37s on the critical path of EVERY iteration only to catch compile/type
    // errors the dev server tolerates — and it clobbers the dev server's .next,
    // forcing a stop/build/restart. Swap it for a fast `tsc --noEmit` typecheck
    // (type errors are the common build-fatal class, and the agent self-heals
    // them like any build failure). The authoritative production build belongs
    // to the publish/deploy gate, where the artifact is needed and must pass
    // before mainnet. Leave the dev server running — no stop/restart churn.
    sendAll('progress', {
      message: 'Live preview running — type-checking and browser QA',
      data: 'build-proxy-preview-qa',
    });
    const endCheck = startBuildTimelinePhase(session, 'typecheck');
    buildResult = await typecheckProject(projectDir, {
      sessionId: session.sessionId,
      sendAll,
      log,
    });
    finishBuildTimelinePhase(endCheck, {
      success: !!buildResult.success,
      skippedReason: buildResult.skipped,
      durationMs: buildResult.duration,
    });
    log.info('Proxy-mode preview validated via typecheck (full build deferred to publish)', {
      sessionId: session.sessionId,
      scaffoldId: session.scaffoldId,
      success: !!buildResult.success,
      skipped: buildResult.skipped || null,
      durationMs: buildResult.duration,
    });
  } else {
    // Static / built-frontend scaffolds (scaffold-react, …):
    // produce dist/ with a real bundler — the preview serves those files.
    sendAll('progress', { message: 'Building project...', data: 'npm install && npm run build' });
    const endBuildPhase = startBuildTimelinePhase(session, 'build', {
      hasBuildScript: true,
    });
    buildResult = await buildProjectFn(projectDir, {
      sessionId: session.sessionId,
      onProgress: (msg) => sendAll('progress', { message: msg, data: 'build' }),
    });
    finishBuildTimelinePhase(endBuildPhase, {
      success: !!buildResult.success,
      skippedReason: buildResult.skipped,
      durationMs: buildResult.duration,
    });
  }

  if (!buildResult.success) {
    await handleBuildFailure({
      session,
      run,
      projectId,
      currentBuildId,
      buildResult,
      sendAll,
      log,
      setPreviewState,
      captureErrorFn,
      sanitizeBuildOutputFn,
    });
    return { buildResult };
  }
  run.verdict.lastBuildError = null;

  await normalizeBuildOutput({ projectDir, session, sendAll, log });

  const validation = await validateAndSyncPreviewState({
    session,
    run,
    projectId,
    projectDir,
    currentBuildId,
    buildResult,
    validateBuildFn,
    setPreviewState,
  });

  if (run.verdict.qaReady) {
    await gitCommitFn(projectDir, 'build: generate dist/');
  }

  return { buildResult, validation };
}

async function handleBuildFailure({
  session,
  run,
  projectId,
  currentBuildId,
  buildResult,
  sendAll,
  log,
  setPreviewState,
  captureErrorFn,
  sanitizeBuildOutputFn,
}) {
  log.warn('Build failed', { sessionId: session.sessionId, error: buildResult.error?.slice(0, 500) });
  sendAll('progress', { message: `Build failed: ${buildResult.error?.slice(0, 200)}`, data: 'build-error' });
  // Capture the TAIL of the build output — the fatal error (e.g. the Next
  // static-export "Export encountered an error … exiting the build" line)
  // lands at the end, after non-fatal warnings. Slicing the head would miss
  // it, hiding the real failure from both the deterministic auto-repair and
  // the model.
  run.verdict.lastBuildError = sanitizeBuildOutputFn(buildResult.error?.slice(-2500));
  run.verdict.settle({ ok: false, reason: 'build-error' });
  captureErrorFn(new Error(`Build failed: ${(buildResult.error || '').slice(0, 200)}`), {
    session_id: session.sessionId,
    model: session.model,
    project_id: projectId,
    build_phase: 'npm_build',
    build_log_tail: (buildResult.error || '').slice(-1500),
  });

  try {
    const previewState = finalizePreviewStatePayload({
      validation: {
        ok: false,
        reason: 'build-error',
        buildLog: (buildResult.error || '').slice(-3000),
        hint: 'Build failed - see log for details.',
      },
      currentBuildId,
      now: Date.now(),
    });
    await setPreviewState({ projectId, previewState });
  } catch (vErr) {
    log.debug('build-failure previewState write skipped', { error: vErr.message });
  }
}

// Fast stand-in for a full production build on the proxy-mode (Next dev) path.
// `next build` enforces TypeScript by default (the scaffold keeps that gate on),
// and tsconfig is incremental + skipLibCheck, so `tsc --noEmit` catches the same
// type errors in a few seconds against the already-installed deps. Returns the
// same { success, error, duration, skipped } shape as buildProject so the
// downstream failure/self-heal path is unchanged. Never throws — a missing
// tsconfig or absent tsc is treated as "nothing to check" so tooling gaps can't
// fail a working build (browser QA still gates rendering).
async function typecheckProject(projectDir, { sessionId, sendAll, log }) {
  if (!await fileExists(path.join(projectDir, 'tsconfig.json'))) {
    return { success: true, skipped: 'no-tsconfig', duration: 0 };
  }
  const tscPath = path.join(projectDir, 'node_modules', 'typescript', 'bin', 'tsc');
  if (!await fileExists(tscPath)) {
    log.warn('Typecheck unavailable (skipped)', { sessionId, reason: 'typescript-not-installed' });
    return { success: true, skipped: 'tsc-unavailable', duration: 0 };
  }
  sendAll('progress', { message: 'Type-checking your app…', data: 'typecheck' });
  const start = Date.now();
  return await new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [tscPath, '--noEmit', '--pretty', 'false'], {
        cwd: projectDir,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      log.warn('Typecheck could not spawn (skipped)', { sessionId, error: err.message });
      resolve({ success: true, skipped: 'tsc-unavailable', duration: Date.now() - start });
      return;
    }
    let out = '';
    const cap = (b) => { if (out.length < 20_000) out += b.toString(); };
    child.stdout.on('data', cap);
    child.stderr.on('data', cap);
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, 60_000);
    child.on('error', (err) => {
      clearTimeout(timer);
      log.warn('Typecheck could not run (skipped)', { sessionId, error: err.message });
      resolve({ success: true, skipped: 'tsc-unavailable', duration: Date.now() - start });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      const duration = Date.now() - start;
      if (code === 0) {
        log.info('Typecheck passed', { sessionId, durationMs: duration });
        resolve({ success: true, duration });
      } else {
        log.warn('Typecheck failed', { sessionId, durationMs: duration, code });
        resolve({ success: false, error: out.trim() || `tsc exited with code ${code}`, duration });
      }
    });
  });
}

async function normalizeBuildOutput({ projectDir, session, sendAll, log }) {
  try {
    const distExists = await fileExists(path.join(projectDir, 'dist', 'index.html'));
    if (distExists) return;

    for (const altDir of ['build', 'out', 'public/build']) {
      const altIndex = path.join(projectDir, altDir, 'index.html');
      if (!await fileExists(altIndex)) continue;

      const altPath = path.join(projectDir, altDir);
      const distPath = path.join(projectDir, 'dist');
      await fs.rename(altPath, distPath);
      log.info('Normalized build output', { from: altDir, to: 'dist', sessionId: session.sessionId });
      sendAll('progress', { message: `Build output moved from ${altDir}/ to dist/`, data: 'build-normalize' });
      break;
    }
  } catch (normErr) {
    log.debug('Output dir normalization skipped', { error: normErr.message });
  }
}

async function validateAndSyncPreviewState({
  session,
  run,
  projectId,
  projectDir,
  currentBuildId,
  buildResult,
  validateBuildFn,
  setPreviewState,
}) {
  try {
    const validation = await validateBuildFn({
      projectId,
      projectPath: projectDir,
      scaffoldId: session.scaffoldId,
      projectType: session.projectType,
      buildLog: buildResult.error || '',
      buildExitCode: 0,
      proxyPort: session.devServerPort,
    });
    run.verdict.settle(validation);
    const previewState = finalizePreviewStatePayload({
      validation,
      currentBuildId,
      now: Date.now(),
    });
    await setPreviewState({ projectId, previewState });
    return validation;
  } catch (vErr) {
    run.verdict.settle({ ok: false, reason: 'validator-error', hint: vErr.message });
    try {
      const failedState = finalizePreviewStatePayload({
        validation: { ok: false, reason: 'validator-error', hint: vErr.message },
        currentBuildId,
        now: Date.now(),
      });
      await setPreviewState({ projectId, previewState: failedState });
    } catch (_) { /* best-effort */ }
    return { ok: false, reason: 'validator-error', hint: vErr.message };
  }
}

async function fileExists(filePath) {
  return fs.access(filePath).then(() => true).catch(() => false);
}
