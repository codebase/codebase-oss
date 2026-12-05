import { backendFetch, getBackendHttpBase } from '@/lib/backend';
import { getPreviewDomain, previewOriginFor } from '@/lib/previewOrigin';
import { getLiveRootModuleUrl } from './liveRootPreview';

const PREVIEW_ERROR_BODY = /Cannot GET\s+\//i;
const PREVIEW_GATEWAY_BODY = /(?:404\s*Not\s*Found|502\s*Bad\s*Gateway|503\s*Service\s*Unavailable|ECONNREFUSED)/i;

export const PREVIEW_STARTUP_RETRY_MS = 2_000;
export const PREVIEW_STARTUP_MAX_ATTEMPTS = 90;

type PreviewFetch = (url: string, init?: RequestInit) => Promise<Response>;
type PreviewSleep = (delayMs: number, signal: AbortSignal) => Promise<void>;

async function defaultSleep(delayMs: number, signal: AbortSignal) {
  if (signal.aborted) return;

  await new Promise<void>((resolve) => {
    const timeout = { current: undefined as ReturnType<typeof setTimeout> | undefined };
    const finish = () => {
      if (timeout.current) clearTimeout(timeout.current);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    timeout.current = setTimeout(finish, delayMs);
    if (signal.aborted) {
      finish();
      return;
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

export async function previewResponseIsUsable(response: Response) {
  if (!response.ok) return false;

  try {
    const body = await response.text();
    return !PREVIEW_ERROR_BODY.test(body) && !PREVIEW_GATEWAY_BODY.test(body);
  } catch {
    // A successful response with an unreadable body can still be mounted.
    return true;
  }
}

/** One readiness check; resolves true once the preview can be mounted. */
export type PreviewProbe = (signal: AbortSignal) => Promise<boolean>;

/** Fetch the preview itself. Only valid where the page can read it (same origin, or public). */
export function directPreviewProbe(url: string, fetchImpl: PreviewFetch = fetch): PreviewProbe {
  return async (signal) => {
    const response = await fetchImpl(url, { method: 'GET', cache: 'no-store', signal });
    return previewResponseIsUsable(response);
  };
}

/**
 * Ask the platform, as the signed-in owner, whether the preview server
 * answers. A private preview on its own origin refuses a browser probe that
 * carries no access cookie, and the token-bearing iframe that would set that
 * cookie is only mounted after readiness, so probing it directly deadlocks.
 * A viewer the platform refuses (not the owner) can only see a public
 * preview, which the direct probe reads.
 */
export function platformPreviewProbe({
  projectId,
  path = '',
  previewUrl,
  fetchImpl = backendFetch,
  directFetchImpl = fetch,
}: {
  projectId: string;
  path?: string;
  previewUrl: string;
  fetchImpl?: PreviewFetch;
  directFetchImpl?: PreviewFetch;
}): PreviewProbe {
  const query = path ? `?${new URLSearchParams({ path }).toString()}` : '';
  const endpoint = `${getBackendHttpBase()}/project/${encodeURIComponent(projectId)}/preview-readiness${query}`;
  const direct = directPreviewProbe(previewUrl, directFetchImpl);
  return async (signal) => {
    const response = await fetchImpl(endpoint, { method: 'GET', cache: 'no-store', signal });
    if (response.status === 401 || response.status === 403 || response.status === 404) return direct(signal);
    if (!response.ok) return false;
    const data = (await response.json().catch(() => null)) as { ready?: unknown } | null;
    return data?.ready === true;
  };
}

/**
 * The project whose private preview origin `url` points at, or null for the
 * same-origin dev path (NEXT_PUBLIC_PREVIEW_DOMAIN unset).
 */
export function previewOriginProjectId(url: string, domain = getPreviewDomain()): string | null {
  const encoded = url.match(/^https:\/\/[^/]+\/preview\/([^/?#]+)\//)?.[1];
  if (!encoded) return null;
  let projectId: string;
  try { projectId = decodeURIComponent(encoded); } catch { return null; }
  const origin = previewOriginFor(projectId, domain);
  return origin && url.startsWith(`${origin}/`) ? projectId : null;
}

/**
 * The readiness check for a preview URL (and optionally a module inside it):
 * through the platform when the preview lives on its own origin, otherwise
 * the same-origin dev path directly.
 */
export function previewStartupProbe({
  previewUrl,
  path = '',
  domain = getPreviewDomain(),
}: {
  previewUrl: string;
  path?: string;
  domain?: string;
}): PreviewProbe {
  const target = path ? getLiveRootModuleUrl(previewUrl, path) : previewUrl;
  const projectId = previewOriginProjectId(previewUrl, domain);
  if (projectId) return platformPreviewProbe({ projectId, path, previewUrl: target });
  return directPreviewProbe(target);
}

/**
 * Poll until the preview is usable. Resolves false when aborted or when the
 * budget runs out; callers tell those apart with `signal.aborted`.
 */
export async function waitForPreviewStartup({
  probe,
  signal,
  sleep = defaultSleep,
  maxAttempts = PREVIEW_STARTUP_MAX_ATTEMPTS,
}: {
  probe: PreviewProbe;
  signal: AbortSignal;
  sleep?: PreviewSleep;
  maxAttempts?: number;
}) {
  for (let attempt = 0; attempt < maxAttempts && !signal.aborted; attempt += 1) {
    try {
      if (await probe(signal)) return true;
    } catch {
      if (signal.aborted) return false;
    }

    if (attempt < maxAttempts - 1) {
      await sleep(PREVIEW_STARTUP_RETRY_MS, signal);
    }
  }

  return false;
}
