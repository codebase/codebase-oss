import { getBackendHttpBase } from '@/lib/backend';
import { authedBackendFetch } from '@/lib/backendAuth';

/**
 * Request the project ZIP. The export route sits behind requireAuthOrSession
 * on a different origin, so it goes through authedBackendFetch. Every 401 it
 * can return — `missing_auth` from the session check, `auth_required` from
 * the first-build gate — is fixed by signing in, so a 401 calls
 * `onSignInRequired` (open the sign-in modal) and resolves to null. Any
 * other response is the caller's to read.
 */
export async function requestProjectExport(
  projectId: string,
  onSignInRequired: () => void,
): Promise<Response | null> {
  const response = await authedBackendFetch(
    `${getBackendHttpBase()}/project/${encodeURIComponent(projectId)}/export`,
  );
  if (response.status === 401) {
    onSignInRequired();
    return null;
  }
  return response;
}
