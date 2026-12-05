/**
 * Where a project's live preview loads from.
 *
 * Generated apps are untrusted code. With NEXT_PUBLIC_PREVIEW_DOMAIN set,
 * each project gets its own origin, https://p-<projectId>.<domain>/, so a
 * preview can reach neither the platform's cookies nor another preview.
 * Without it (local development) previews stay on the same-origin
 * /preview/<id>/ path that next.config.ts rewrites to the backend.
 */
import { backendFetch, getBackendHttpBase } from './backend';

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
// Live previews are p-<id>.<domain>, gallery snapshots g-<id>.<domain>. The
// prefixes let the preview domain be the published-sites domain, where a
// bare <id>.<domain> is the published site. Keep in step with
// backend/lib/previewAccess.js.
const PREVIEW_LABEL_PREFIX = 'p-';
const GALLERY_LABEL_PREFIX = 'g-';

export function getPreviewDomain(raw: string | undefined = process.env.NEXT_PUBLIC_PREVIEW_DOMAIN): string {
  const value = String(raw || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  if (!value) return '';
  const labels = value.split('.');
  return labels.length >= 2 && labels.every((label) => DNS_LABEL.test(label)) ? value : '';
}

/** The project's own preview origin, or null when previews are same-origin. */
export function previewOriginFor(projectId: string | null | undefined, domain = getPreviewDomain()): string | null {
  if (!domain || !projectId || !DNS_LABEL.test(projectId)) return null;
  if (projectId.startsWith(GALLERY_LABEL_PREFIX) || projectId.startsWith(PREVIEW_LABEL_PREFIX)) return null;
  const label = `${PREVIEW_LABEL_PREFIX}${projectId}`;
  return DNS_LABEL.test(label) ? `https://${label}.${domain}` : null;
}

/** A published project's gallery-snapshot origin, or null when same-origin. */
export function galleryOriginFor(projectId: string | null | undefined, domain = getPreviewDomain()): string | null {
  if (!domain || !projectId) return null;
  const label = `${GALLERY_LABEL_PREFIX}${projectId}`;
  return DNS_LABEL.test(label) ? `https://${label}.${domain}` : null;
}

/**
 * URL of a gallery snapshot's entry page. `apiBase` is the backend base
 * that already ends in /api (same-origin dev path only).
 */
export function galleryPreviewUrl(projectId: string, apiBase: string, domain = getPreviewDomain()): string {
  const origin = galleryOriginFor(projectId, domain);
  if (origin) return `${origin}/index.html`;
  return `${apiBase}/gallery-preview/${encodeURIComponent(projectId)}/index.html`;
}

/**
 * On its own origin a snapshot may keep that origin (localStorage works);
 * on the platform host it must stay opaque so it cannot use our cookies.
 */
export function galleryFrameSandbox(src: string, domain = getPreviewDomain()): string {
  let hostname = '';
  try { hostname = new URL(src).hostname; } catch { /* relative: platform host */ }
  const ownOrigin = Boolean(domain)
    && hostname.startsWith(GALLERY_LABEL_PREFIX)
    && hostname.endsWith(`.${domain}`);
  return ownOrigin ? 'allow-scripts allow-same-origin' : 'allow-scripts';
}

/** Base preview URL (no query) for a project. */
export function buildPreviewUrl(projectId: string, domain = getPreviewDomain()): string {
  const path = `/preview/${encodeURIComponent(projectId)}/`;
  const origin = previewOriginFor(projectId, domain);
  return origin ? `${origin}${path}` : path;
}

/** Adds the cache-buster and, on a preview origin, the one-time access token. */
export function withPreviewQuery(url: string, { refreshKey, token }: { refreshKey: number; token?: string | null }): string {
  const params = new URLSearchParams();
  if (token) params.set('pt', token);
  params.set('t', String(refreshKey));
  return `${url}${url.includes('?') ? '&' : '?'}${params.toString()}`;
}

export interface PreviewAccessToken {
  token: string;
  expiresAt: number;
}

/**
 * Ask the backend (owner-only) for a short-lived token that lets the
 * preview origin serve this private project. Returns null for viewers who
 * are not the owner; public previews load without one.
 */
export async function fetchPreviewToken(projectId: string): Promise<PreviewAccessToken | null> {
  try {
    const res = await backendFetch(
      `${getBackendHttpBase()}/project/${encodeURIComponent(projectId)}/preview-token`,
      { method: 'POST' },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { token?: unknown; expiresAt?: unknown };
    if (typeof data.token !== 'string' || typeof data.expiresAt !== 'number') return null;
    return { token: data.token, expiresAt: data.expiresAt };
  } catch {
    return null;
  }
}
