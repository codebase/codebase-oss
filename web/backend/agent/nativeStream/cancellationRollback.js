import { restorePreviewAfterRollback } from '../buildRepairLoop.js';
import { restoreCancelledProjectWorktree } from './modelStreamRunner.js';

/**
 * Restore both source and the user-visible preview after an explicit Stop.
 * This never calls a model: built frontends are rebuilt deterministically and
 * live Next previews are restarted through the same rollback helper used by
 * the bounded repair path.
 */
export async function restoreUserCancelledProject({
  abortCause,
  projectDir,
  session,
  sendAll,
  baseline,
  restoreSource = restoreCancelledProjectWorktree,
  restorePreview = restorePreviewAfterRollback,
} = {}) {
  if (abortCause?.code !== 'user-cancelled') return null;

  let source;
  try {
    source = await restoreSource(projectDir, baseline);
  } catch (error) {
    return {
      restored: false,
      reason: error?.message || 'rollback-error',
      paths: [],
      previewRestored: false,
    };
  }
  if (!source?.restored) {
    return {
      restored: false,
      reason: source?.reason || 'rollback-failed',
      paths: Array.isArray(source?.paths) ? source.paths : [],
      previewRestored: false,
    };
  }

  try {
    const preview = await restorePreview({ session, projectDir, sendAll });
    return {
      ...source,
      previewRestored: preview?.ok !== false,
      preview: preview
        ? { ok: preview.ok !== false, restarted: preview.restarted === true }
        : null,
    };
  } catch (error) {
    return {
      ...source,
      previewRestored: false,
      preview: { ok: false, error: String(error?.message || error).slice(0, 500) },
    };
  }
}
