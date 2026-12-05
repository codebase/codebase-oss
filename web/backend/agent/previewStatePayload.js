/**
 * Pure helper that maps a `buildValidator.validate()` result into the
 * `previewState` payload expected by `internal.projects.setPreviewState`.
 *
 * Extracted from nativeStreamProcessor.js so the mapping can be unit
 * tested and re-used across the build-start, build-failure-short-circuit,
 * and post-validator code paths without duplicating the shape logic.
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — Convex propagation contract
 */

const BUILD_LOG_TAIL = 4000;
const PREVIEW_FAILURE_REASONS = new Set([
  'missing-entry',
  'protected-file-modified',
  'dependency-install-failed',
  'build-error',
  'no-output',
  'invalid-config',
  'browser-runtime-error',
  'browser-resource-error',
  'browser-route-error',
  'browser-link-error',
  'browser-content-error',
  'browser-intent-mismatch',
  'browser-seo-error',
  'browser-structure-error',
  'browser-a11y-error',
  'browser-jsonld-error',
  'browser-contrast-error',
  'browser-layout-quality-error',
  'browser-smoke-failed',
  'browser-navigation-failed',
  'render-error',
  'empty-body',
  'no-changes',
  'unknown',
]);

export function normalizePreviewFailureReason(reason) {
  return PREVIEW_FAILURE_REASONS.has(reason) ? reason : 'unknown';
}

/**
 * @param {object} args
 * @param {object} args.validation     Result of buildValidator.validate()
 * @param {string} args.currentBuildId Build identity set via setLatestBuildId
 * @param {number} args.now            Unix epoch ms, injected for testability
 * @returns {Record<string, any>} The previewState payload (ready | failed).
 */
export function finalizePreviewStatePayload({ validation, currentBuildId, now }) {
  // The Convex `previewStateValidator` requires `buildId: v.string()`
  // (NOT optional). Callers that hit the partial-success / terminal
  // error paths often don't have a `currentBuildId` because
  // `setLatestBuildId` only fires on the success path. When buildId is
  // missing, the JSON serialization omits it entirely, the mutation
  // fails validation, and `callInternalProjectsMutation` swallows the
  // error and returns false — leaving the project visibly stuck at
  // status=created/previewState=null even though we just wrote
  // "previewState=ready" to the log. Synthesize a stable fallback so
  // the field always satisfies the validator.
  const safeBuildId = (typeof currentBuildId === 'string' && currentBuildId)
    ? currentBuildId
    : `synthetic-${now}`;
  if (validation?.ok) {
    return {
      status: 'ready',
      entry: validation.entry ?? '',
      baseDir: validation.baseDir ?? '',
      proxyMode: !!validation.proxyMode,
      buildId: safeBuildId,
      validatedAt: now,
      ...(validation.proxyPort ? { proxyPort: validation.proxyPort } : {}),
    };
  }
  return {
    status: 'failed',
    error: {
      reason: normalizePreviewFailureReason(validation?.reason),
      hint: validation?.hint || 'Validation failed.',
      ...(validation?.missing ? { missing: validation.missing } : {}),
      ...(validation?.protectedModified ? { protectedModified: validation.protectedModified } : {}),
      ...(validation?.buildLog ? { buildLog: validation.buildLog.slice(-BUILD_LOG_TAIL) } : {}),
    },
    buildId: safeBuildId,
    validatedAt: now,
  };
}
