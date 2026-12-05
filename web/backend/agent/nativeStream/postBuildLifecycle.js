import { projectService } from '../../services/projectService.js';
import { captureError } from '../../lib/sentry.js';
import { persistArchitectureGraph } from '../../ws/architectureGraph.js';
import { gitCommit } from '../buildHelpers.js';
import { persistSession } from '../sessionManager.js';
import {
  finishBuildTimelinePhase,
  startBuildTimelinePhase,
} from '../build/timelinePhases.js';
import { runPostBuildBundler } from '../build/postBuildBundler.js';
import { buildRunFor } from '../buildRun.js';

/** Current HEAD of the project repo, or null when it can't be read. */
async function readHeadCommit(projectDir) {
  try {
    const { execSync } = await import('child_process');
    return execSync('git rev-parse HEAD', {
      cwd: projectDir, encoding: 'utf-8', timeout: 5_000, stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || null;
  } catch {
    return null;
  }
}

async function markAnonBuildDone(session, log) {
  if (!session._anonIdentifier) return;

  try {
    const { markBuildDone } = await import('../../services/freeTurnService.js');
    await markBuildDone(session._anonIdentifier);
  } catch (err) {
    log.warn('markBuildDone failed (non-fatal)', { error: err.message });
  }
}

export async function completeProjectAndCommit({ session, run = buildRunFor(session), projectId, projectDir, isFollowUp, log }) {
  await projectService.completeProject(projectId);
  session.buildCompleted = true;
  persistSession(session.sessionId);
  await markAnonBuildDone(session, log);

  session.previewErrors = [];
  if (run) {
    run.verdict.validationWarnings = [];
    run.verdict.lastBuildError = null;
  }

  const commitMsg = isFollowUp
    ? `follow-up: ${(session.lastFollowUpPrompt || 'update').slice(0, 60)}`
    : `initial build: ${(session.originalPrompt || 'project').slice(0, 60)}`;
  // Record the exact pre-build commit so a later rollback resets to *this*
  // tree. Deriving it as HEAD~1 after the fact is one commit too far back
  // whenever gitCommit turns out to be a no-op (nothing staged, or it refused
  // the repo), and rolling back that far discards the user's last good build —
  // which is how a rolled-back follow-up ended up serving the bare scaffold.
  // bd code-pta8.
  // Once per build turn: the timeout salvage re-runs this after the failed
  // candidate was committed, and re-reading HEAD then would make "rollback"
  // reset to that broken candidate.
  if (run && !run.preBuildCommitRecorded) {
    run.preBuildCommitHash = await readHeadCommit(projectDir);
    run.preBuildCommitRecorded = true;
  }
  await gitCommit(projectDir, commitMsg);

  persistArchitectureGraph(projectDir).catch((err) =>
    log.warn('Architecture graph generation failed', { error: err.message }));
}

/**
 * Bundle (or typecheck) the committed tree. Returns the bundler's result —
 * `{ buildResult?, validation?, skipped? }` — or null when the phase itself
 * threw, so callers can tell "built" from "no build step" from "unknown".
 */
export async function runBundlerPhase({
  session,
  run = buildRunFor(session),
  projectId,
  projectDir,
  currentBuildId,
  sendAll,
  setPreviewState,
  log,
}) {
  try {
    return await runPostBuildBundler({
      session,
      run,
      projectId,
      projectDir,
      currentBuildId,
      sendAll,
      log,
      startBuildTimelinePhase,
      finishBuildTimelinePhase,
      setPreviewState,
    });
  } catch (err) {
    log.warn('Post-build bundler step failed', {
      error: err.message,
      sessionId: session.sessionId,
    });
    captureError(err, {
      session_id: session.sessionId,
      project_id: session.projectId,
      build_phase: 'post_build_bundler',
    });
    return null;
  }
}
