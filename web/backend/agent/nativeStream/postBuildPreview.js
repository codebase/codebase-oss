import {
  allocateAvailablePort,
  getServerBasePath,
  startServer,
} from '../../services/processManager.js';
import { persistSession } from '../sessionManager.js';
import { probePreviewHealthy } from '../previewHealthProbe.js';
import { smokePreview } from '../previewSmokeTest.js';
import { buildRunFor } from '../buildRun.js';
import {
  finishBuildTimelinePhase,
  startBuildTimelinePhase,
} from '../build/timelinePhases.js';

export function localPreviewUrl({ projectId, port, getBasePath = getServerBasePath }) {
  const basePath = getBasePath(projectId).replace(/\/$/, '');
  return `http://127.0.0.1:${port}${basePath}/`;
}

/**
 * The probe runs after the build's verdict and bill are final. Whatever it
 * finds is reported as a degraded preview — a distinct event plus a Convex
 * state a reloading client can read — and never rewrites qaReady or the
 * failure marker, which would retroactively change a completed build.
 */
async function reportDegradedPreview({
  session,
  run,
  port,
  projectId,
  stage,
  reason,
  evidence,
  hint,
  sendAll,
  setPreviewState,
  log,
}) {
  log.error('Post-build preview degraded', {
    sessionId: session.sessionId,
    port,
    stage,
    reason,
    evidence,
  });
  session.previewDegraded = { stage, reason, hint, at: Date.now() };
  sendAll('preview-degraded', {
    projectId,
    port,
    stage,
    reason,
    ...(evidence ? { evidence } : {}),
    hint,
  });
  await setPreviewState({
    projectId,
    previewState: {
      status: 'failed',
      error: {
        reason: 'unknown',
        hint,
        ...(evidence ? { buildLog: evidence } : {}),
      },
      buildId: run?.id || session.currentBuildId || `${projectId}-preview-${stage}-degraded`,
      validatedAt: Date.now(),
    },
  }).catch((err) =>
    log.warn('previewState sync after degraded probe failed', { error: err.message, projectId }));
}

async function handleHealthyPreviewProbe({
  result,
  session,
  run,
  port,
  projectId,
  previewUrl,
  sendAll,
  setPreviewState,
  log,
}) {
  sendAll('preview-healthy', {
    port,
    latencyMs: result.latencyMs,
    status: result.status,
  });
  log.info('Preview health probe passed', {
    sessionId: session.sessionId,
    port,
    latencyMs: result.latencyMs,
  });

  const smoke = await smokePreview({ url: previewUrl });
  if (smoke.ok) return;

  await reportDegradedPreview({
    session,
    run,
    port,
    projectId,
    stage: 'smoke',
    reason: smoke.reason,
    evidence: smoke.evidence,
    hint: `Preview compiled but page broken: ${smoke.reason}${smoke.evidence ? ' — ' + smoke.evidence : ''}`,
    sendAll,
    setPreviewState,
    log,
  });
}

async function handleUnhealthyPreviewProbe({
  result,
  session,
  run,
  port,
  projectId,
  sendAll,
  setPreviewState,
  log,
}) {
  await reportDegradedPreview({
    session,
    run,
    port,
    projectId,
    stage: 'health',
    reason: result.reason,
    hint: `Preview server bound :${port} but doesn't serve: ${result.reason}`,
    sendAll,
    setPreviewState,
    log,
  });
}

function probePreviewInBackground({ session, run, port, projectId, sendAll, setPreviewState, log }) {
  const previewUrl = localPreviewUrl({ projectId, port });
  probePreviewHealthy({ url: previewUrl })
    .then(async (result) => {
      if (result.healthy) {
        await handleHealthyPreviewProbe({
          result,
          session,
          run,
          port,
          projectId,
          previewUrl,
          sendAll,
          setPreviewState,
          log,
        });
        return;
      }
      await handleUnhealthyPreviewProbe({
        result,
        session,
        run,
        port,
        projectId,
        sendAll,
        setPreviewState,
        log,
      });
    })
    .catch((err) => log.warn('Preview health probe threw', { error: err.message }));
}

export async function startPostBuildPreview({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  valid,
  sendAll,
  setPreviewState,
  log,
}) {
  if (!valid || !['node-backend', 'fullstack', 'nextjs'].includes(session.projectType)) {
    return;
  }

  const endPreviewStartPhase = startBuildTimelinePhase(session, 'preview-start');
  try {
    let port = session.projectType === 'nextjs' ? session.devServerPort : null;
    if (port) {
      sendAll('progress', {
        message: 'Live preview already running — reusing dev server',
        data: 'preview-reuse',
      });
      log.info('Reusing existing live preview server', {
        sessionId: session.sessionId,
        port,
      });
    } else {
      sendAll('progress', {
        message: 'Starting backend server...',
        data: 'Starting server',
      });
      port = await allocateAvailablePort();
      await startServer(projectId, projectDir, port);
    }
    persistSession(session.sessionId);
    sendAll('server-started', { port, projectId });
    finishBuildTimelinePhase(endPreviewStartPhase, {
      success: true,
      port,
    });
    log.info('Backend server started', { sessionId: session.sessionId, port });

    probePreviewInBackground({
      session,
      run,
      port,
      projectId,
      sendAll,
      setPreviewState,
      log,
    });
  } catch (err) {
    finishBuildTimelinePhase(endPreviewStartPhase, {
      success: false,
      error: err.message,
    });
    log.error('Failed to start backend server', {
      sessionId: session.sessionId,
      error: err.message,
    });
    const hint = `Preview server failed to start: `;
    if (run) {
      run.verdict.settle({ ok: false, reason: 'server-start-failed', hint });
      run.verdict.lastBuildFailure = { reason: 'server-start-failed', hint, at: Date.now() };
    }
    try {
      await setPreviewState({
        projectId,
        previewState: {
          status: 'failed',
          error: {
            reason: 'unknown',
            hint: `Preview server failed to start: ${err.message}`,
          },
          buildId: run?.id || session.currentBuildId || `${projectId}-server-start-failed`,
          validatedAt: Date.now(),
        },
      });
    } catch (convexErr) {
      log.warn('previewState sync after server-start fail also failed', {
        error: convexErr.message,
        projectId,
      });
    }
    sendAll('error', {
      message: `Preview server failed to start: ${err.message}`,
      errorType: 'server_start',
    });
  }
}
