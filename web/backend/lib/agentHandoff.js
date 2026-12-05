/**
 * What an API caller needs to hand a build to its human.
 *
 * A private preview lives on its own origin and refuses anyone without a
 * short-lived access token, so the legacy `/preview/<id>/` path is useless
 * outside the owner's browser session. For the key's owner this mints the
 * same token the workspace iframe uses and returns a link that works once
 * opened, plus the workspace page, the source download and, when the build
 * did not succeed, a readable failure.
 */
import { mintPreviewToken, previewUrl as previewOriginUrl, PREVIEW_TOKEN_PARAM } from './previewAccess.js';
import { describeBuildFailure } from './buildFailure.js';
import { createLogger } from './logger.js';

const log = createLogger('AgentHandoff');
const DEFAULT_APP_URL = 'https://codebase.design';

function trimBase(value) {
  return String(value || '').trim().replace(/\/+$/, '');
}

/** Public origin of the web app (where /workspace lives). */
export function publicAppUrl(env = process.env) {
  return trimBase(env.NEXT_PUBLIC_APP_URL || env.PUBLIC_APP_URL || env.NEXTAUTH_URL) || DEFAULT_APP_URL;
}

/** Public base of the REST API. */
export function publicApiUrl(env = process.env) {
  return trimBase(env.API_BASE_URL) || publicAppUrl(env);
}

export function workspaceUrlFor(projectId, env = process.env) {
  return `${publicAppUrl(env)}/workspace/${encodeURIComponent(projectId)}`;
}

/** Zip of the project source; needs the caller's key with projects:read. */
export function sourceUrlFor(projectId, env = process.env) {
  return `${publicApiUrl(env)}/api/v1/projects/${encodeURIComponent(projectId)}/export`;
}

/**
 * Only the project's owner, holding builds:read (admin:* implies it), may
 * receive a preview token. An admin key reading someone else's build gets
 * everything but the token.
 */
export function callerMayMintPreview(req, ownerUserId) {
  const scopes = req?.apiKey?.scopes || [];
  const scoped = scopes.includes('builds:read') || scopes.includes('admin:*');
  return scoped && !!req?.userId && !!ownerUserId && ownerUserId === req.userId;
}

function previewAccess(projectId, now) {
  const base = previewOriginUrl(projectId);
  // No preview domain (local development): previews are same-origin.
  if (!base) return { previewUrl: `${publicAppUrl()}/preview/${encodeURIComponent(projectId)}/`, previewExpiresAt: null };
  try {
    const minted = mintPreviewToken(projectId, { now });
    const url = new URL(base);
    url.searchParams.set(PREVIEW_TOKEN_PARAM, minted.token);
    return { previewUrl: url.toString(), previewExpiresAt: minted.expiresAt };
  } catch (error) {
    log.warn('Preview token mint failed for API handoff', { projectId, error: error.message });
    return { previewUrl: null, previewExpiresAt: null };
  }
}

/**
 * @param {{ userId?: string, apiKey?: { scopes?: string[] } }} req
 * @param {{ projectId?: string|null, ownerUserId?: string|null, outcome?: object|null, now?: number }} input
 */
export function buildHandoff(req, { projectId, ownerUserId, outcome = null, now = Date.now() } = {}) {
  const failure = describeBuildFailure(outcome);
  if (!projectId) {
    return { previewUrl: null, previewExpiresAt: null, workspaceUrl: null, sourceUrl: null, failure };
  }
  const preview = callerMayMintPreview(req, ownerUserId)
    ? previewAccess(projectId, now)
    : { previewUrl: null, previewExpiresAt: null };
  return {
    ...preview,
    workspaceUrl: workspaceUrlFor(projectId),
    sourceUrl: sourceUrlFor(projectId),
    failure,
  };
}
