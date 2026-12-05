export function workspaceSessionCacheKey(workspaceId: string): string {
  return `codebase_projectSession_${workspaceId}`;
}

type SessionStorage = Pick<Storage, 'setItem'>;

export function persistWorkspaceSession(
  workspaceId: string | null | undefined,
  sessionId: string | null | undefined,
  storage?: SessionStorage,
): boolean {
  if (!workspaceId || !sessionId) return false;

  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
    if (!target) return false;
    target.setItem(workspaceSessionCacheKey(workspaceId), sessionId);
    return true;
  } catch {
    return false;
  }
}
