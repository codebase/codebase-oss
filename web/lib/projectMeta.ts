/**
 * Project metadata operations — authed backend routes (code-73zu).
 *
 * These used to be direct Convex mutations from the browser, which meant
 * ownership rested on a client-supplied (or omitted) userId. The Convex
 * functions are internalMutations now; the backend derives identity from
 * the session cookie and passes a verified userId. Convex stays the
 * write target, so reactive useQuery subscriptions still update live.
 */
import { backendFetch, getBackendHttpBase } from './backend';
import { rateLimitedErrorFrom } from './rateLimitBackoff';

async function metaRequest(path: string, init: RequestInit = {}): Promise<void> {
  const res = await backendFetch(`${getBackendHttpBase()}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const rateLimited = rateLimitedErrorFrom(res);
    if (rateLimited) throw rateLimited;
    const body = await res.json().catch(() => null);
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
}

const projectBase = (projectId: string) =>
  `/project/${encodeURIComponent(projectId)}/meta`;

export function renameProject(projectId: string, name: string): Promise<void> {
  return metaRequest(`${projectBase(projectId)}/rename`, {
    method: 'PUT',
    body: JSON.stringify({ name }),
  });
}

export function moveProject(projectId: string, folderId: string | null): Promise<void> {
  return metaRequest(`${projectBase(projectId)}/move`, {
    method: 'PUT',
    body: JSON.stringify({ folderId }),
  });
}

export function deleteProject(projectId: string): Promise<void> {
  return metaRequest(projectBase(projectId), { method: 'DELETE' });
}

export function setProjectTemplate(
  projectId: string,
  isTemplate: boolean,
  templateDescription?: string,
): Promise<void> {
  return metaRequest(`${projectBase(projectId)}/template`, {
    method: 'PUT',
    body: JSON.stringify({ isTemplate, templateDescription }),
  });
}

export function updateProjectGitRepo(
  projectId: string,
  settings: { gitRepoUrl?: string; gitProvider?: string; gitBranch?: string },
): Promise<void> {
  return metaRequest(`${projectBase(projectId)}/git-repo`, {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

/**
 * Debounced build-log persistence target. `keepalive` lets the final
 * beforeunload flush survive page teardown (the old direct Convex
 * mutation silently lost that write).
 */
export function persistSessionBuildLog(
  sessionId: string,
  payload: { buildLogEntries?: unknown[]; toolExecutionLog?: unknown[] },
): Promise<void> {
  return metaRequest(`/sessions/${encodeURIComponent(sessionId)}/build-log`, {
    method: 'PUT',
    body: JSON.stringify(payload),
    keepalive: true,
  });
}
