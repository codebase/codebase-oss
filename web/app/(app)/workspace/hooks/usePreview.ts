'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/convex/_generated/api';
import { getBackendHttpBase } from '../utils';
import {
  buildPreviewUrl,
  fetchPreviewToken,
  previewOriginFor,
  withPreviewQuery,
} from '@/lib/previewOrigin';

export interface PreviewError {
  type: string;
  message: string;
  source: string;
  line: number;
  col: number;
}

const MAX_PREVIEW_ERRORS = 20;

function cappedString(value: unknown, max: number): string {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function finiteInt(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/**
 * Preview errors come from generated (untrusted) app code. Keep only the
 * fields the workspace renders and forwards to the agent, as bounded strings
 * and numbers, so a hostile preview cannot flood the UI or the build prompt.
 */
export function sanitizePreviewErrors(raw: unknown): PreviewError[] | null {
  if (!Array.isArray(raw)) return null;
  return raw
    .filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object')
    .slice(0, MAX_PREVIEW_ERRORS)
    .map((entry) => ({
      type: cappedString(entry.type, 32),
      message: cappedString(entry.message, 1_000),
      source: cappedString(entry.source, 300),
      line: finiteInt(entry.line),
      col: finiteInt(entry.col),
    }))
    .filter((entry) => entry.message.length > 0);
}

/** Only the workspace's own preview iframe may report into it. */
export function isPreviewFrameSource(source: MessageEventSource | null, doc: Document = document): boolean {
  if (!source) return false;
  const frames = doc.querySelectorAll<HTMLIFrameElement>('iframe.easy-preview-iframe');
  return Array.from(frames).some((frame) => frame.contentWindow === source);
}

// Structured validator error shape — mirrors the `failed` branch of the
// Convex previewState union. Surfaced so the preview surface can render a
// specific message per reason instead of a generic "Preview unavailable".
export interface ValidatorError {
  reason:
    | 'missing-entry'
    | 'protected-file-modified'
    | 'dependency-install-failed'
    | 'build-error'
    | 'no-output'
    | 'invalid-config'
    | 'browser-runtime-error'
    | 'browser-resource-error'
    | 'browser-route-error'
    | 'browser-link-error'
    | 'browser-content-error'
    | 'browser-intent-mismatch'
    | 'browser-contrast-error'
    | 'browser-smoke-failed'
    | 'browser-navigation-failed'
    | 'render-error'
    | 'empty-body'
    | 'unknown';
  hint: string;
  missing?: string[];
  protectedModified?: string[];
  buildLog?: string;
}


interface ReadyPreviewState {
  entry?: string;
  proxyMode: boolean;
  proxyPort?: number;
}

interface ActivePreviewState extends ReadyPreviewState {
  source?: 'baseline' | 'last-green' | 'current';
  buildId?: string;
  validatedAt?: number;
  updatedAt?: number;
  lastHealthyAt?: number;
}

export interface WsPreviewState {
  status: 'ready' | 'failed';
  entry?: string;
  proxyMode?: boolean;
  proxyPort?: number;
  reason?: string;
  hint?: string;
}

export function fallbackReadyPreviewState(projectType?: string | null): ReadyPreviewState {
  const proxyMode = projectType === 'node-backend'
    || projectType === 'fullstack'
    || projectType === 'nextjs';
  return {
    proxyMode,
    entry: proxyMode ? '' : 'index.html',
  };
}

export interface UsePreviewReturn {
  devServerUrl: string | null;
  setDevServerUrl: React.Dispatch<React.SetStateAction<string | null>>;
  previewRefreshKey: number;
  setPreviewRefreshKey: React.Dispatch<React.SetStateAction<number>>;
  previewErrors: PreviewError[];
  setPreviewErrors: React.Dispatch<React.SetStateAction<PreviewError[]>>;
  showPreviewErrors: boolean;
  setShowPreviewErrors: React.Dispatch<React.SetStateAction<boolean>>;
  iframeSrc: string | null;
  previewError: ValidatorError | null;
  isBuilding: boolean;
  previewStatus: 'building' | 'ready' | 'failed' | null;
  setWsPreviewOverride: React.Dispatch<React.SetStateAction<WsPreviewState | null>>;
  /** Re-mint the private-preview token and reload the iframe from current project state. */
  reloadPreview: () => void;
}

export function usePreview(projectId?: string | null, viewerUserId?: string | null): UsePreviewReturn {
  const [devServerUrl, setDevServerUrl] = useState<string | null>(null);
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);
  const [previewErrors, setPreviewErrors] = useState<PreviewError[]>([]);
  const [showPreviewErrors, setShowPreviewErrors] = useState(false);
  const [wsPreviewOverride, setWsPreviewOverride] = useState<WsPreviewState | null>(null);

  // ── Convex reactive preview state (validator-as-gate §4 step 7) ──
  // projects.previewState is the authoritative source of truth — set at
  // build-start by setLatestBuildId and finalized after npm run build by
  // setPreviewState. We subscribe here and push the derived URL into
  // local state so the iframe memo and existing consumers keep working.
  const project = useQuery(
    api.projects.get,
    projectId ? { projectId, viewerUserId: viewerUserId || undefined } : 'skip',
  );
  const previewState = project?.previewState;
  const activePreview = (project as { activePreview?: ActivePreviewState } | null | undefined)?.activePreview;

  const derivePreviewUrl = useCallback((ready: ReadyPreviewState | null | undefined) => {
    if (!project) return null;
    if (!ready) return null;
    // The project's own origin when NEXT_PUBLIC_PREVIEW_DOMAIN is set, so
    // generated code never runs beside the platform's cookies; otherwise the
    // same-origin /preview/<id>/ path next.config.ts rewrites in local dev.
    // The backend resolves the static build entry or live proxy from the
    // project id, so every framework loads from this canonical root.
    return buildPreviewUrl(project.projectId);
  }, [project]);

  // Private previews on their own origin need an owner-minted access token
  // on the first load; the preview origin turns it into its own cookie.
  // Keyed by the canonical id the preview URL is built from, not by the
  // route param, which can be an alias (uuid / session id).
  const previewProjectId = (project?.projectId as string | undefined) ?? null;
  const previewOrigin = previewOriginFor(previewProjectId);
  const [previewToken, setPreviewToken] = useState<{
    projectId: string;
    token: string | null;
    expiresAt: number;
  } | null>(null);
  useEffect(() => {
    if (!previewOrigin || !previewProjectId) return;
    const current = previewToken?.projectId === previewProjectId ? previewToken : null;
    if (current && current.expiresAt - Date.now() > 60_000) return;
    let cancelled = false;
    void fetchPreviewToken(previewProjectId).then((minted) => {
      if (cancelled) return;
      // Non-owners get no token: public previews load without one, and a
      // failed mint is retried after a short back-off rather than hammered.
      setPreviewToken({
        projectId: previewProjectId,
        token: minted?.token ?? null,
        expiresAt: minted?.expiresAt ?? Date.now() + 2 * 60_000,
      });
    });
    return () => { cancelled = true; };
  }, [previewOrigin, previewProjectId, previewRefreshKey, previewToken]);

  const reloadPreview = useCallback(() => {
    // Dropping the token makes the effect above mint a fresh one, so a
    // failed or stale mint cannot keep a ready preview from mounting.
    setPreviewToken(null);
    setPreviewRefreshKey((key) => key + 1);
  }, []);

  // Last URL we successfully derived from a 'ready' previewState. Held
  // across 'building' and 'failed' transitions so the iframe doesn't unmount
  // every follow-up turn. The failed state is still surfaced separately via
  // previewError, but the known-good preview stays visible behind it.
  const lastReadyUrlRef = useRef<string | null>(null);
  const lastProjectIdRef = useRef<string | null | undefined>(projectId);

  useEffect(() => {
    if (lastProjectIdRef.current === projectId) return;
    lastProjectIdRef.current = projectId;
    lastReadyUrlRef.current = null;
    setDevServerUrl(null);
    setPreviewErrors([]);
    setShowPreviewErrors(false);
    setWsPreviewOverride(null);
  }, [projectId]);

  const reactiveDevServerUrl = useMemo(() => {
    if (!project) return null;
    const state = previewState as (typeof previewState & { lastReady?: ReadyPreviewState }) | undefined;
    const activePreviewUrl = derivePreviewUrl(activePreview);

    if (previewState?.status === 'ready') {
      const url = derivePreviewUrl(previewState) ?? activePreviewUrl;
      lastReadyUrlRef.current = url;
      return url;
    }

    // WS fast-path: backend said "ready" over WS before Convex caught up.
    // New completion payloads carry the validator's exact preview shape.
    // The project-type fallback keeps older backend payloads safe during a
    // rolling activation, including Next/proxy projects whose entry is `/`.
    if (wsPreviewOverride?.status === 'ready' && (previewState?.status as string | undefined) !== 'ready') {
      const wsReadyUrl = typeof wsPreviewOverride.proxyMode === 'boolean'
        ? derivePreviewUrl({
            proxyMode: wsPreviewOverride.proxyMode,
            entry: wsPreviewOverride.entry,
            proxyPort: wsPreviewOverride.proxyPort,
          })
        : null;
      const url = wsReadyUrl
        ?? lastReadyUrlRef.current
        ?? activePreviewUrl
        ?? derivePreviewUrl(fallbackReadyPreviewState(project.type));
      if (url) lastReadyUrlRef.current = url;
      return url;
    }

    if (previewState?.status === 'building') {
      const url = lastReadyUrlRef.current ?? activePreviewUrl ?? derivePreviewUrl(state?.lastReady);
      if (url) lastReadyUrlRef.current = url;
      return url;
    }

    if (previewState?.status === 'failed') {
      const url = lastReadyUrlRef.current ?? activePreviewUrl ?? derivePreviewUrl(state?.lastReady);
      if (url) lastReadyUrlRef.current = url;
      return url;
    }

    if (activePreviewUrl) {
      lastReadyUrlRef.current = activePreviewUrl;
      return activePreviewUrl;
    }

    if (!previewState && project.status === 'completed') {
      const url = derivePreviewUrl(fallbackReadyPreviewState(project.type));
      if (url) {
        lastReadyUrlRef.current = url;
        return url;
      }
    }

    return null;
  }, [previewState, wsPreviewOverride, activePreview, project, derivePreviewUrl]);

  useEffect(() => {
    if (reactiveDevServerUrl && reactiveDevServerUrl !== devServerUrl) {
      setDevServerUrl(reactiveDevServerUrl);
    }
  }, [reactiveDevServerUrl, devServerUrl]);

  const previewError: ValidatorError | null =
    previewState?.status === 'failed'
      ? (previewState.error as ValidatorError)
      : wsPreviewOverride?.status === 'failed'
        ? { reason: (wsPreviewOverride.reason ?? 'unknown') as ValidatorError['reason'], hint: wsPreviewOverride.hint ?? '' }
        : null;

  const isBuilding = previewState?.status === 'building' && wsPreviewOverride?.status !== 'ready' && wsPreviewOverride?.status !== 'failed';

  // Listen for preview iframe errors via postMessage
  useEffect(() => {
    // Accept messages from either the backend origin (legacy direct iframe
    // src) OR the same workspace origin (the new /preview/* rewrite path).
    // Both are trusted: the backend serves the proxied preview through Next,
    // so messages bubble up under window.location.origin even though the
    // content is a generated user app.
    const backendOrigin = (() => {
      try { return new URL(getBackendHttpBase()).origin; } catch { return ''; }
    })();
    const sameOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    // On a per-project preview origin, only that project's origin may talk.
    const allowedOrigins = new Set(
      (previewOrigin ? [previewOrigin] : [backendOrigin, sameOrigin]).filter(Boolean),
    );

    const handleMessage = (event: MessageEvent) => {
      if (allowedOrigins.size > 0 && !allowedOrigins.has(event.origin)) return;
      // Same origin is not enough: on the shared /preview path any window on
      // this origin (another tab's preview, a popup) could post here.
      if (!isPreviewFrameSource(event.source)) return;
      if (event.data?.type !== 'codebase-preview-error') return;
      const errors = sanitizePreviewErrors(event.data.errors);
      if (errors) setPreviewErrors(errors);
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [previewOrigin]);

  // Recompute iframe src when URL changes OR when preview needs refresh.
  // previewRefreshKey doubles as the cache-buster query param so it is a
  // real reactive dependency, not a trigger smuggled past the deps array.
  const iframeSrc = useMemo(() => {
    if (!devServerUrl) return null;
    if (!previewOrigin) return withPreviewQuery(devServerUrl, { refreshKey: previewRefreshKey });
    // Wait for the token decision so a private preview does not first load
    // its "private" page and then reload.
    if (!previewToken || previewToken.projectId !== previewProjectId) return null;
    return withPreviewQuery(devServerUrl, { refreshKey: previewRefreshKey, token: previewToken.token });
  }, [devServerUrl, previewRefreshKey, previewOrigin, previewToken, previewProjectId]);

  // Merge Convex previewState with WS override — WS wins when it carries
  // a terminal verdict and Convex hasn't caught up yet.
  const previewStatus: 'building' | 'ready' | 'failed' | null =
    previewState?.status === 'ready' ? 'ready'
      : wsPreviewOverride?.status === 'ready' ? 'ready'
      : previewState?.status === 'failed' ? 'failed'
      : wsPreviewOverride?.status === 'failed' ? 'failed'
      : previewState?.status === 'building' ? 'building'
      : null;

  return {
    devServerUrl, setDevServerUrl,
    previewRefreshKey, setPreviewRefreshKey,
    previewErrors, setPreviewErrors,
    showPreviewErrors, setShowPreviewErrors,
    iframeSrc,
    previewError,
    isBuilding,
    previewStatus,
    setWsPreviewOverride,
    reloadPreview,
  };
}
