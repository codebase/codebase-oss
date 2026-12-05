import path from 'path';
import { userDirName } from '../../lib/projectPaths.js';
import { glueBuildComplete, isGlueAvailable } from '../../glue/glueClient.js';
import { persistSession } from '../sessionManager.js';
import { shadowBuildLedger } from '../sessionLogShadowWriter.js';
import { buildRunFor } from '../buildRun.js';

const SYSTEM_FILES = new Set(['AGENTS.md', 'plan.md', '.codebase-metadata.json']);
const HISTORY_EXCLUDE_FILES = new Set([...SYSTEM_FILES, 'README.md']);
const STORAGE_SKIP = new Set(['node_modules', '.git', '.phrase', '.codebase']);

export function recordFollowUpHistory({ session, isFollowUp, files, buildModel }) {
  if (!isFollowUp || !session.lastFollowUpPrompt) return;

  if (!session.followUpHistory) session.followUpHistory = [];
  session.followUpHistory.push({
    prompt: session.lastFollowUpPrompt,
    filesChanged: files
      .map((file) => file.name)
      .filter((name) => !HISTORY_EXCLUDE_FILES.has(name) && !name.startsWith('.')),
    model: buildModel,
    timestamp: new Date().toISOString(),
  });
}

/** The line `done` ships with while the summarizer is still writing. */
export function fallbackCompletionSummary({ files, fileCount, isFollowUp }) {
  return isFollowUp
    ? `Updated ${fileCount} file(s)`
    : `Project built successfully with ${files.length} file(s)`;
}

/**
 * Record the summary wherever the build's completion is read back: the
 * status API's lastBuildOutcome (already written by the time the summarizer
 * returns), the follow-up history, and the slot the turn's finally block
 * reads if it has not run yet. Returns false when a newer build has started.
 */
export function applyCompletionSummary({ session, run = null, summary, isFollowUp, buildStartedAt }) {
  if (!summary) return false;
  if (buildStartedAt && session.buildStartedAt !== buildStartedAt) return false;
  if (run && session.currentRun === run) run.completionSummary = summary;
  if (session.lastBuildOutcome?.status === 'completed') {
    session.lastBuildOutcome = { ...session.lastBuildOutcome, summary };
  }
  if (isFollowUp && session.followUpHistory?.length > 0) {
    session.followUpHistory[session.followUpHistory.length - 1].summary = summary;
  }
  return true;
}

/**
 * The one-to-three sentence completion message, also the build status
 * `summary`. A follow-up is described from the change that was asked for and
 * the files this turn changed (not the whole project, which says nothing
 * about the change). The generic line is only for when the summarizer is
 * unavailable, fails, or twice returns nothing.
 */
export async function buildCompletionSummary({ session, run = buildRunFor(session), files, fileCount, isFollowUp, log }) {
  let summary;
  if (isGlueAvailable()) {
    try {
      const changed = isFollowUp && Array.isArray(run?.progress?.filesCreated)
        ? run.progress.filesCreated.filter((name) => typeof name === 'string' && name)
        : [];
      const fileNames = (changed.length ? changed : files.map((file) => file.name))
        .filter((name) => !SYSTEM_FILES.has(name))
        .join(', ');
      const convoLines = (session.followUpHistory || []).slice(-5).map(
        (history) => `- "${history.prompt}"${history.summary ? ` → ${history.summary}` : ''}`,
      ).join('\n');
      const convoSummary = convoLines ? `Recent conversation:\n${convoLines}` : '';
      const ask = () => glueBuildComplete(
        session.originalPrompt,
        fileNames,
        isFollowUp,
        session.lastFollowUpPrompt || '',
        convoSummary,
      );
      // A reasoning model can spend its whole budget thinking and answer
      // with nothing; one more try usually gets a sentence.
      summary = String((await ask()) || '').trim() || String((await ask()) || '').trim();
      if (!summary) log.warn('Glue build complete returned no text, using fallback', { isFollowUp });
    } catch (err) {
      log.warn('Glue build complete failed, using fallback', { error: err.message });
    }
  }

  return summary || fallbackCompletionSummary({ files, fileCount, isFollowUp });
}

export function recordBuildLedger({ session, files, buildModel, isFollowUp }) {
  const userFiles = files
    .map((file) => file.name)
    .filter((name) => !HISTORY_EXCLUDE_FILES.has(name) && !name.startsWith('.'));
  const entry = {
    model: buildModel,
    filesChanged: userFiles,
    fileCount: userFiles.length,
    isFollowUp,
    timestamp: new Date().toISOString(),
  };
  session.buildLedger.push(entry);
  shadowBuildLedger(session, entry);
}

export function persistSuccessfulBuildArtifacts({
  session,
  projectDir,
  files,
  fileCount,
  buildModel,
  isFollowUp,
  summary,
  log,
}) {
  persistSession(session.sessionId);
  void syncProjectToStorage({ session, projectDir, files, log });
  saveProjectMemory({
    session,
    projectDir,
    files,
    fileCount,
    buildModel,
    isFollowUp,
    summary,
    log,
  });
}

export function syncProjectToStorage({ session, projectDir, files, log }) {
  if (!projectDir || files.length === 0) return;

  return import('../../lib/storage.js')
    .catch((err) => {
      log.warn('storage module import failed', { error: err.message });
      return null;
    })
    .then(async (mod) => {
      if (!mod) return;
      const { putObject, isStorageAvailable } = mod;
      try {
        if (!await isStorageAvailable()) return;
        const { promises: fsAsync } = await import('fs');
        // Same owner segment as the on-disk folder, so storage hydration of
        // the Convex projectDir finds these keys.
        const s3Prefix = `${userDirName(session.userId)}/${path.basename(projectDir)}/`;
        const walkAndUpload = async (dir, prefix = '') => {
          const entries = await fsAsync.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            if (entry.name.startsWith('.') && STORAGE_SKIP.has(entry.name)) continue;
            if (STORAGE_SKIP.has(entry.name)) continue;
            const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
            const full = path.join(dir, entry.name);
            if (entry.isFile()) {
              const content = await fsAsync.readFile(full);
              await putObject(`${s3Prefix}${rel}`, content);
            } else if (entry.isDirectory()) {
              await walkAndUpload(full, rel);
            }
          }
        };
        await walkAndUpload(projectDir);
        log.info('Project synced to S3', {
          sessionId: session.sessionId,
          prefix: s3Prefix,
        });
      } catch (err) {
        log.warn('S3 sync failed', {
          sessionId: session.sessionId,
          error: err.message,
        });
      }
    });
}

function saveProjectMemory({ session, projectDir, files, fileCount, isFollowUp, summary, log }) {
  if (fileCount <= 0 || !projectDir) return;

  import('../memoryManager.js')
    .catch((err) => {
      log.debug('memoryManager import failed', { error: err.message });
      return null;
    })
    .then(async (mod) => {
      if (!mod) return;
      try {
        // Update the single rolling project overview rather than appending a
        // build-log file per build — keeps project memory signal-rich.
        await mod.updateProjectOverview(projectDir, {
          originalPrompt: session.originalPrompt,
          files,
          isFollowUp,
          followUpPrompt: session.lastFollowUpPrompt,
          summary,
        });
      } catch (err) {
        log.debug('Memory save failed', { error: err.message });
      }
    });
}
