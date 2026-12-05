/**
 * Pure logic for the validator-as-gate preview state mutations.
 *
 * This module exists so the race-protection, buildLog-truncation, and
 * status-sync behavior can be unit tested without needing the (currently
 * broken on this branch) convex-test runner. The actual Convex mutation
 * handlers in projects.ts are thin wrappers that load the project row,
 * call into these pure functions, and apply the returned patch.
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — Convex propagation contract
 */

// ─── Types ──────────────────────────────────────────────────────────────

export type PreviewFailureReason =
  | "missing-entry"
  | "protected-file-modified"
  | "dependency-install-failed"
  | "build-error"
  | "no-output"
  | "invalid-config"
  | "browser-runtime-error"
  | "browser-resource-error"
  | "browser-route-error"
  | "browser-link-error"
  | "browser-content-error"
  | "browser-intent-mismatch"
  | "browser-seo-error"
  | "browser-structure-error"
  | "browser-a11y-error"
  | "browser-jsonld-error"
  | "browser-contrast-error"
  | "browser-layout-quality-error"
  | "browser-smoke-failed"
  | "browser-navigation-failed"
  | "render-error"
  | "empty-body"
  | "unknown";

export type PreviewErrorPayload = {
  reason: PreviewFailureReason;
  missing?: string[];
  protectedModified?: string[];
  buildLog?: string;
  hint: string;
};

export type PreviewStateReady = {
  status: "ready";
  entry: string;
  baseDir: string;
  proxyMode: boolean;
  proxyPort?: number;
  buildId: string;
  validatedAt: number;
};

export type LastReadyPreviewState = Omit<PreviewStateReady, "status">;

export type ActivePreviewSource = "baseline" | "last-green" | "current";

export type ActivePreview = LastReadyPreviewState & {
  source: ActivePreviewSource;
  updatedAt: number;
  lastHealthyAt?: number;
};

export type PreviewStateBuilding = {
  status: "building";
  buildId: string;
  validatedAt: number;
  lastReady?: LastReadyPreviewState;
};

export type PreviewStateFailed = {
  status: "failed";
  error: PreviewErrorPayload;
  buildId: string;
  validatedAt: number;
  lastReady?: LastReadyPreviewState;
};

export type PreviewStateCanceled = {
  status: "canceled";
  reason: "user-cancelled" | "system-cancelled";
  buildId: string;
  validatedAt: number;
  lastReady?: LastReadyPreviewState;
};

export type PreviewState = PreviewStateBuilding | PreviewStateReady | PreviewStateFailed | PreviewStateCanceled;

/**
 * The subset of the projects row that the logic functions actually read.
 * Using a narrow type keeps the tests simple — they can pass a plain object
 * without stubbing the full Convex row shape.
 */
export type ProjectRowForPreviewLogic = {
  latestBuildId?: string;
  status: string;
  previewState?: PreviewState;
  activePreview?: ActivePreview;
};

export type ProjectPatch = {
  previewState: PreviewState;
  status: string;
  updatedAt: number;
  latestBuildId?: string;
  activePreview?: ActivePreview;
};

// ─── Constants ──────────────────────────────────────────────────────────

/** Max length of the buildLog stored in Convex. Tail is preserved. */
export const BUILD_LOG_MAX_CHARS = 4000;

// ─── Pure logic ─────────────────────────────────────────────────────────

/**
 * Compute the patch for `setLatestBuildId`.
 *
 * At build-start, we unconditionally:
 *   - Set latestBuildId to the new build's id (race protection anchor)
 *   - Flip previewState to 'building' so all tabs see it reactively
 *   - Sync projects.status to 'building'
 */
export function computeSetLatestBuildIdPatch(
  buildId: string,
  now: number = Date.now(),
  previousPreviewState?: PreviewState,
  previousActivePreview?: ActivePreview,
): ProjectPatch {
  const lastReady = extractLastReady(previousPreviewState);
  const activePreview = previousActivePreview ?? activePreviewFromLastReady(lastReady, now);
  return {
    latestBuildId: buildId,
    previewState: {
      status: "building",
      buildId,
      validatedAt: now,
      ...(lastReady ? { lastReady } : {}),
    },
    status: "building",
    updatedAt: now,
    ...(activePreview ? { activePreview } : {}),
  };
}

/**
 * Compute the patch for `setPreviewState`.
 *
 * Returns `null` if the incoming write is stale (its buildId does not match
 * the project's latestBuildId). The caller should silently skip the patch
 * in that case — a newer build has already superseded this result.
 *
 * Returns a patch object otherwise, with:
 *   - buildLog truncated to BUILD_LOG_MAX_CHARS (defense in depth)
 *   - projects.status synced atomically with previewState.status
 */
export function computeSetPreviewStatePatch(
  project: ProjectRowForPreviewLogic,
  previewState: PreviewState,
  now: number = Date.now(),
): ProjectPatch | null {
  // Race protection: discard writes from builds that are no longer current.
  // If latestBuildId is set AND doesn't match the incoming build, this is
  // a stale result from a build that's been superseded.
  if (project.latestBuildId && previewState.buildId !== project.latestBuildId) {
    return null;
  }

  const withLastReady = attachLastReady(previewState, project.previewState);
  const sanitized = truncateBuildLog(withLastReady);
  const projectStatus = deriveProjectStatus(sanitized.status, project.status);
  const activePreview = deriveActivePreview(sanitized, project, now);

  return {
    previewState: sanitized,
    status: projectStatus,
    updatedAt: now,
    ...(activePreview ? { activePreview } : {}),
  };
}

export function extractLastReady(previewState?: PreviewState): LastReadyPreviewState | undefined {
  if (!previewState) return undefined;
  if (previewState.status === "ready") {
    const { status: _status, ...lastReady } = previewState;
    return lastReady;
  }
  return previewState.lastReady;
}

function attachLastReady(previewState: PreviewState, previousPreviewState?: PreviewState): PreviewState {
  if (previewState.status === "ready") return previewState;
  if (previewState.lastReady) return previewState;
  const lastReady = extractLastReady(previousPreviewState);
  return lastReady ? { ...previewState, lastReady } : previewState;
}

export function activePreviewFromReady(
  ready: PreviewStateReady,
  now: number = Date.now(),
  source: ActivePreviewSource = "current",
): ActivePreview {
  const { status: _status, ...lastReady } = ready;
  return {
    ...lastReady,
    source,
    updatedAt: now,
    lastHealthyAt: ready.validatedAt,
  };
}

export function activePreviewFromLastReady(
  lastReady: LastReadyPreviewState | undefined,
  now: number = Date.now(),
  source: ActivePreviewSource = "last-green",
): ActivePreview | undefined {
  if (!lastReady) return undefined;
  return {
    ...lastReady,
    source,
    updatedAt: now,
    lastHealthyAt: lastReady.validatedAt,
  };
}

export function deriveActivePreview(
  previewState: PreviewState,
  project: Pick<ProjectRowForPreviewLogic, "previewState" | "activePreview">,
  now: number = Date.now(),
): ActivePreview | undefined {
  if (previewState.status === "ready") return activePreviewFromReady(previewState, now);
  if (project.activePreview) return project.activePreview;
  return activePreviewFromLastReady(extractLastReady(previewState) ?? extractLastReady(project.previewState), now);
}

/**
 * Truncate the buildLog inside a failed PreviewState to at most
 * BUILD_LOG_MAX_CHARS characters, preserving the TAIL (most recent stderr).
 *
 * Returns the input unchanged for non-failed states or when the log is
 * already short enough. The discriminated union narrows the type so we only
 * touch error on the failed branch.
 */
export function truncateBuildLog(previewState: PreviewState): PreviewState {
  if (previewState.status !== "failed") return previewState;
  if (!previewState.error.buildLog) return previewState;
  if (previewState.error.buildLog.length <= BUILD_LOG_MAX_CHARS) return previewState;

  return {
    ...previewState,
    error: {
      ...previewState.error,
      buildLog: previewState.error.buildLog.slice(-BUILD_LOG_MAX_CHARS),
    },
  };
}

/**
 * Derive the new value for the legacy `projects.status` field based on
 * the incoming previewState status. 'failed' stays distinguishable from
 * 'completed' so downstream consumers (success-gated turn debit, history
 * surfacing, project list filters) can tell a QA-passed build apart from
 * one whose output is not previewable.
 */
export function deriveProjectStatus(
  previewStateStatus: PreviewState["status"],
  currentProjectStatus: string,
): string {
  if (previewStateStatus === "building") return "building";
  if (previewStateStatus === "ready") return "completed";
  if (previewStateStatus === "failed") return "failed";
  if (previewStateStatus === "canceled") return "canceled";
  return currentProjectStatus;
}
