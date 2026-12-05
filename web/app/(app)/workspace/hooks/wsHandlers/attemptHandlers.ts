import { notifications } from '@mantine/notifications';
import { authedBackendFetch } from '@/lib/backendAuth';
import { getBackendHttpBase } from '../../utils';
import type { AttemptDiff, AttemptFileChange, PreservedAttempt } from '../../types';
import type { WsHandlerContext, WsPayload } from './types';

/**
 * A follow-up that fails its checks is rolled back, and the backend keeps the
 * attempt on a branch (`attempt-preserved`, also `completion.preservedAttempt`).
 * The user can ask for its diff (`attempt-diff`) or keep it anyway
 * (`restore-attempt` → `attempt-restored`). A refusal of either request comes
 * back as a plain `error`, which handleError routes here while a request is
 * pending, so it never reads as a failed build.
 */

function parseFiles(value: unknown): AttemptFileChange[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((f): f is { status?: unknown; path?: unknown } => !!f && typeof f === 'object')
    .filter((f) => typeof f.path === 'string')
    .map((f) => ({ status: typeof f.status === 'string' ? f.status : 'M', path: f.path as string }));
}

export function parsePreservedAttempt(data: WsPayload): PreservedAttempt | null {
  if (!data || typeof data.ref !== 'string' || !data.ref) return null;
  const files = parseFiles(data.files);
  return {
    ref: data.ref,
    commit: typeof data.commit === 'string' ? data.commit : '',
    ...(typeof data.baseCommit === 'string' ? { baseCommit: data.baseCommit } : {}),
    files,
    fileCount: typeof data.fileCount === 'number' ? data.fileCount : files.length,
    summary: typeof data.summary === 'string' ? data.summary : '',
  };
}

export function handleAttemptPreserved(data: WsPayload, ctx: WsHandlerContext): void {
  const attempt = parsePreservedAttempt(data);
  if (!attempt) return;
  ctx.setPreservedAttempt(attempt);
  ctx.setAttemptDiff(null);
}

export function handleAttemptDiff(data: WsPayload, ctx: WsHandlerContext): void {
  if (!data || typeof data.ref !== 'string') return;
  ctx.attemptActionRef.current = null;
  const diff: AttemptDiff = {
    ref: data.ref,
    patch: typeof data.patch === 'string' ? data.patch : '',
    truncated: data.truncated === true,
    files: parseFiles(data.files),
  };
  ctx.setAttemptDiff(diff);
}

export function handleAttemptRestored(data: WsPayload, ctx: WsHandlerContext): void {
  if (!data || typeof data.ref !== 'string') return;
  ctx.attemptActionRef.current = null;
  ctx.setPreservedAttempt((prev) => (prev?.ref === data.ref ? null : prev));
  ctx.setAttemptDiff((prev) => (prev?.ref === data.ref ? null : prev));
  // The kept attempt is now the project: the rolled-back outcome no longer
  // describes it, so leave the failure surface for the preview.
  ctx.setBuildOutcome('success');
  ctx.setStopCause(null);
  ctx.setStopMessage(null);
  ctx.setBuildCompleted(true);
  ctx.setPreviewRefreshKey((key) => key + 1);
  ctx.refreshCommits();
  ctx.addLog('info', `Kept the saved attempt (${parseFiles(data.files).length} file(s))`);
  notifications.show({
    message: data.previewOk === false
      ? 'Your change is back. The preview did not restart cleanly; reload it if it looks stale.'
      : 'Your change is back in the project.',
    color: data.previewOk === false ? 'yellow' : 'teal',
    autoClose: 5000,
  });
  const projectId = typeof data.projectId === 'string' ? data.projectId : null;
  if (projectId) void refreshFileTree(projectId, ctx);
}

async function refreshFileTree(projectId: string, ctx: WsHandlerContext): Promise<void> {
  try {
    const response = await authedBackendFetch(`${getBackendHttpBase()}/project/${encodeURIComponent(projectId)}/files`);
    if (!response.ok) return;
    const body = await response.json() as { files?: Array<{ name: string; path: string; fullPath?: string; size?: number }> };
    if (!Array.isArray(body.files)) return;
    ctx.setFiles(body.files.map((f) => ({
      name: f.name,
      path: f.path,
      fullPath: f.fullPath || f.path,
      type: 'file' as const,
      size: f.size,
    })));
  } catch {
    // The tree refreshes again on the next build event or drawer open.
  }
}

/**
 * An `error` that answers a pending attempt request. Returns true when it was
 * one (and has been shown), so the caller skips the build-failure path.
 */
export function handleAttemptRefusal(message: string, ctx: WsHandlerContext): boolean {
  const pending = ctx.attemptActionRef.current;
  if (!pending) return false;
  ctx.attemptActionRef.current = null;
  notifications.show({
    title: pending === 'restore' ? 'Could not keep that change' : 'Could not show that change',
    message,
    color: 'yellow',
    autoClose: 7000,
  });
  return true;
}
