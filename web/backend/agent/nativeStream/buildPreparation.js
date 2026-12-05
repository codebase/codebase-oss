import { validate as validateBuild } from '../../codex/buildValidator.js';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { projectService, projectTypeForScaffold } from '../../services/projectService.js';
import { defaultScaffoldId } from '../../services/scaffoldRegistry.js';
import { prepareProjectDependencies } from '../../services/buildSandbox.js';
import {
  allocateAvailablePort,
  getRunningPort,
  startServer,
} from '../../services/processManager.js';
import { gitCommit } from '../buildHelpers.js';
import { finishBuildTimelinePhase, startBuildTimelinePhase } from '../build/timelinePhases.js';
import { persistSession } from '../sessionManager.js';
import { shipScaffoldBaseline } from '../scaffoldBaselinePreview.js';
import { isKnownScaffoldId } from '../scaffoldManifest.js';
import { resolveScaffoldFromQA } from '../../services/scaffoldResolver.js';
import { ensurePlaceholderAsset } from '../imagePlaceholder.js';
import { writeOwnerProjectContext } from '../projectContext.js';
import { writeAgentsMd } from '../../ws/agentsmd.js';
import { buildRunFor, buildTimelineOf } from '../buildRun.js';

export function shouldDeferFollowUpBaseline({ isFollowUp, runningPort }) {
  return Boolean(isFollowUp) && !runningPort;
}

// A scaffold is supported iff it exists on disk with a manifest — one
// registry (scaffoldManifest.knownScaffoldIds) instead of a private Set
// that drifts. (A stale copy of this list silently sent every
// scaffold-vanilla-minimal session to plain vanilla for months.)
function isSupportedScaffold(scaffoldId) {
  return isKnownScaffoldId(scaffoldId);
}

export function emitInitialBuildEvents({ session, sendAll, isFollowUp }) {
  if (isFollowUp) return;

  sendAll('phase-started', {
    phaseName: 'Building',
    phaseDescription: 'Creating your project files',
  });

  sendAll('build-attribution', {
    userId: session.userId,
    buildCount: session.buildCount || 0,
    timestamp: Date.now(),
  });
}

function realignProjectType({ session, scaffoldId, source, log }) {
  const derivedType = projectTypeForScaffold(scaffoldId);
  if (derivedType && session.projectType !== derivedType) {
    log.info(`Realigned session projectType from ${source}`, {
      sessionId: session.sessionId,
      scaffoldId,
      from: session.projectType,
      to: derivedType,
    });
    session.projectType = derivedType;
  }
}

async function resolveScaffoldId({ session, projectId, isFollowUp, log }) {
  let scaffoldId = session.scaffoldId;
  if (!isSupportedScaffold(scaffoldId)) {
    // Paths that skip the plan flow (direct build, restored session) land here
    // with no scaffold. Hardcoding vanilla meant every such game prompt got a
    // page template; re-run the resolver on the prompt before giving up.
    const resolved = await resolveScaffoldFromQA(
      session.originalPrompt || '',
      session.qaHistory || [],
    );
    log.warn('Missing or unknown scaffoldId on session, resolving from prompt', {
      sessionId: session.sessionId,
      projectId,
      received: scaffoldId ?? null,
      resolved: resolved.scaffoldId,
      reason: resolved.reason,
      isFollowUp,
    });
    scaffoldId = isSupportedScaffold(resolved.scaffoldId)
      ? resolved.scaffoldId
      : defaultScaffoldId('app');
  }
  return scaffoldId;
}

export function shouldReuseExistingScaffold({ scaffoldId, isFollowUp, manifestPresent }) {
  return !!scaffoldId && (isFollowUp || manifestPresent);
}

export const STARTER_PREVIEW_READY_MESSAGE =
  'Starter preview ready — your app is being built now…';
export const CURRENT_PREVIEW_READY_MESSAGE =
  'Current app preview ready — applying your changes now…';

export function getBaselinePreviewReadyMessage(isFollowUp) {
  return isFollowUp ? CURRENT_PREVIEW_READY_MESSAGE : STARTER_PREVIEW_READY_MESSAGE;
}

export async function hasClonedScaffoldManifest(projectDir) {
  const manifestPath = path.join(projectDir, '.codebase', 'scaffold-manifest.json');
  return access(manifestPath).then(() => true).catch(() => false);
}

export async function ensureScaffoldReady({
  session,
  projectId,
  projectDir,
  isFollowUp,
  sendAll,
  log,
}) {
  const { readMetadata } = await import('../../lib/metadata.js');
  const existingMeta = (await readMetadata(projectDir)) || {};
  if (existingMeta.scaffoldId) {
    session.scaffoldId = existingMeta.scaffoldId;
    realignProjectType({
      session,
      scaffoldId: session.scaffoldId,
      source: 'scaffold metadata',
      log,
    });
  }
  // A Base project keeps its recipe across follow-ups and restarts.
  if (existingMeta.recipe && !session.recipe) session.recipe = existingMeta.recipe;

  const manifestPresent = await hasClonedScaffoldManifest(projectDir);
  if (shouldReuseExistingScaffold({
    scaffoldId: existingMeta.scaffoldId,
    isFollowUp,
    manifestPresent,
  })) {
    buildTimelineOf(session)?.mark?.('scaffold', {
      projectType: session.projectType,
      scaffoldId: session.scaffoldId,
      success: true,
      skippedReason: manifestPresent ? 'already-present' : 'legacy-follow-up',
    });
    await ensurePlaceholderAsset(projectDir, session.scaffoldId);
    return;
  }

  if (existingMeta.scaffoldId && !manifestPresent) {
    log.warn('Scaffold metadata exists without cloned scaffold files; cloning initial project now', {
      sessionId: session.sessionId,
      projectId,
      scaffoldId: existingMeta.scaffoldId,
    });
  }

  const scaffoldId = await resolveScaffoldId({ session, projectId, isFollowUp, log });
  log.info('Scaffold missing — cloning now', {
    sessionId: session.sessionId,
    projectId,
    scaffoldId,
    isFollowUp,
  });

  const endScaffoldPhase = startBuildTimelinePhase(session, 'scaffold', { scaffoldId });
  const scaffoldResult = await projectService.scaffoldProject({
    projectPath: projectDir,
    scaffoldId,
    projectId,
  });
  session.scaffoldId = scaffoldId;
  realignProjectType({
    session,
    scaffoldId,
    source: 'cloned scaffold',
    log,
  });

  log.info('Scaffold cloned', {
    projectId,
    scaffoldId,
    fileCount: scaffoldResult.filesCopied.length,
    convexSynced: scaffoldResult.convexSynced,
  });
  await ensurePlaceholderAsset(projectDir, scaffoldId);
  // The system prompt presents CONTEXT.md as the owner's own words; the clone
  // just put the scaffold's file there, so lead it with the owner's request.
  await writeOwnerProjectContext(projectDir, {
    prompt: session.originalPrompt,
    qaHistory: session.qaHistory,
  });
  // The pre-build AGENTS.md refresh ran before this clone and was overwritten
  // by the scaffold's own file; append the platform notes to it now.
  await writeAgentsMd(session.projectDir ? session : { ...session, projectDir });
  await gitCommit(projectDir, `scaffold: ${scaffoldId}`);
  sendAll('progress', {
    message: `Prepared ${scaffoldId} (${scaffoldResult.filesCopied.length} files)`,
    data: 'scaffold-done',
  });
  finishBuildTimelinePhase(endScaffoldPhase, {
    success: true,
    fileCount: scaffoldResult.filesCopied.length,
  });

  try {
    const files = await projectService.getProjectFiles(projectId);
    sendAll('files-snapshot', { files: files || [] });
  } catch (err) {
    log.warn('Failed to emit files-snapshot after scaffold', { error: err.message });
  }
}

export async function createBuildIdAndShipBaseline({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  isFollowUp = false,
  sendAll,
  log,
  setPreviewState,
  setLatestBuildId,
}) {
  const currentBuildId = `${projectId}-${Date.now()}`;
  // Minted before the run exists on the queued path; the run adopts it from
  // the queued baseline when it starts.
  session.currentBuildId = currentBuildId;
  if (run) run.id = currentBuildId;

  const endDependenciesPhase = startBuildTimelinePhase(session, 'dependencies');
  const dependencies = await prepareProjectDependencies(projectDir, {
    sessionId: session.sessionId,
    scaffoldId: session.scaffoldId,
    onProgress: (message) => sendAll('progress', { message, data: 'dependencies' }),
  });
  finishBuildTimelinePhase(endDependenciesPhase, {
    success: dependencies.success,
    skippedReason: dependencies.skipped,
    durationMs: dependencies.duration,
  });
  if (!dependencies.success) {
    throw new Error(`Dependency preparation failed: ${dependencies.error || 'unknown error'}`);
  }

  const endLatestBuildWrite = startBuildTimelinePhase(session, 'convex-write', {
    operation: 'setLatestBuildId',
  });
  const latestBuildSynced = await setLatestBuildId({
    projectId,
    buildId: currentBuildId,
  });
  finishBuildTimelinePhase(endLatestBuildWrite, { success: latestBuildSynced });

  const runningPort = getRunningPort(projectId);
  if (shouldDeferFollowUpBaseline({ isFollowUp, runningPort })) {
    const endBaselinePhase = startBuildTimelinePhase(session, 'baseline-preview');
    finishBuildTimelinePhase(endBaselinePhase, {
      success: false,
      skippedReason: 'follow-up-without-running-preview',
    });
    return currentBuildId;
  }

  // Ship the baseline preview IN THE BACKGROUND. Starting the dev server
  // (turbopack cold-compile) can take ~40s+, and the agent loop doesn't need
  // it — generation writes to disk, the dev server picks the files up via HMR.
  // Running it concurrently (the intended "customizing in real time" flow,
  // previously serialized) takes ~44s off the critical path. Non-fatal on error.
  const endBaselinePhase = startBuildTimelinePhase(session, 'baseline-preview');
  shipScaffoldBaseline({
    projectId,
    projectDir,
    scaffoldId: session.scaffoldId,
    buildId: currentBuildId,
    validate: validateBuild,
    setPreviewState,
    log,
    startDevServer: startServer,
    allocatePort: allocateAvailablePort,
    getRunningPort,
  })
    .then((baseline) => {
      finishBuildTimelinePhase(endBaselinePhase, {
        success: !!baseline.shipped,
        mode: baseline.mode,
        port: baseline.port,
      });
      if (baseline.shipped) {
        if (baseline.port) {
          session.devServerPort = baseline.port;
          persistSession(session.sessionId);
        }
        sendAll('progress', {
          message: getBaselinePreviewReadyMessage(isFollowUp),
          data: 'baseline-ready',
        });
      }
    })
    .catch((err) => {
      finishBuildTimelinePhase(endBaselinePhase, { success: false });
      log?.warn?.('Baseline preview shipping failed (non-fatal)', {
        projectId,
        error: err?.message,
      });
    });

  return currentBuildId;
}
