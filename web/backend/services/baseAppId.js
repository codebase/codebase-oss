/**
 * The `bytes32 appId` a Base app's onchain writes are namespaced by in the
 * shared base-kit contracts (contracts/base-kit): keccak256 of the project
 * id as UTF-8, the same derivation as the kit client's `appIdFor`. Injected
 * as NEXT_PUBLIC_APP_ID into previews and publishes so a project's scores,
 * posts and tips live under one id from the first preview to the live site.
 * Public by construction: anyone can recompute it from the project id, and
 * anyone may write under any appId; the contracts never trust it.
 */
import { keccak256, stringToHex } from 'viem';

export const APP_ID_ENV = 'NEXT_PUBLIC_APP_ID';

/** @param {string} projectId */
export function appIdForProject(projectId) {
  return keccak256(stringToHex(String(projectId)));
}

/** `{ NEXT_PUBLIC_APP_ID }` for a sandbox env map, or `{}` without a project id. */
export function appIdEnv(projectId) {
  if (!projectId) return {};
  return { [APP_ID_ENV]: appIdForProject(projectId) };
}
