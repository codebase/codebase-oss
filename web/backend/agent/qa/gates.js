/**
 * Browser QA gates — the ONLY module allowed to turn browser findings into
 * a blocking verdict.
 *
 * Review contract: any change that lets a new finding produce `ok: false`
 * is a gate promotion and requires the promotion rule to be satisfied —
 * at least two weeks of advisory fire-rate data under an agreed
 * false-positive threshold. This file stays small so that adding a
 * blocking check is a visible, reviewed act instead of a drive-by push.
 */

export const IGNORED_CONSOLE_ERROR_PATTERNS = [
  /Download the React DevTools/i,
  /Critical dependency: the request of a dependency is an expression/i,
  /Failed to load resource:/i,
  // Next.js HMR — page-origin WS upgrade not proxied through the backend
  /WebSocket connection to .*\/_next\/webpack-hmr.* failed/i,
  /webpack-hmr.*Unexpected response code: 400/i,
  // Vite HMR — when the preview is served via the backend's HTTP proxy the
  // browser tries to open ws://<backend-host>:<backend-port>/?token=… for
  // hot reload. The backend WS handler expects session/userId params and
  // returns 400. The page itself renders correctly; the failure is purely
  // a dev-mode hot-reload artifact and must not flip previewState=failed.
  /WebSocket connection to ['"]ws:\/\/[^'"]*\?token=[^'"]+['"] failed/i,
  /Failed to construct 'WebSocket'.*token=/i,
  /\[vite\] (?:server connection lost|failed to connect)/i,
];

// Console output that names an actual crash or a first-frame mismatch. Only
// these console.error messages block a build; everything else an app writes
// to console.error is its own business — the blanket gate hard-failed working
// apps on their own validation logging and on fallout from QA's synthetic
// form submissions (audit P1a).
const BLOCKING_CONSOLE_ERROR_PATTERNS = [
  /hydration|hydrated but|server rendered (?:html|text)/i,
  /\buncaught\b/i,
  /the above error occurred in/i,
];

// A JavaScript exception class in console output names a crash the app
// caught and logged, not output it meant to write. The scaffold stores wrap
// subscribers in try/catch and `console.error('Store subscriber failed', err)`,
// so a ReferenceError thrown on every store update never reached `pageerror`
// and the advisory console gate shipped the app as working (session 9f12533a).
const RUNTIME_EXCEPTION_RE = /\b(?:ReferenceError|TypeError|SyntaxError|RangeError)\b/;
// Aborted or blocked network requests surface as TypeErrors; a reload mid-
// request or the sandbox's SSRF guard produces them with no defect in the app.
const TRANSIENT_NETWORK_RE = /Failed to fetch|NetworkError|TypeError: Load failed|network error|\baborted\b|ERR_(?:BLOCKED|ABORTED|CONNECTION)/i;

export function isRuntimeExceptionFinding(value) {
  const text = String(value || '');
  return RUNTIME_EXCEPTION_RE.test(text) && !TRANSIENT_NETWORK_RE.test(text);
}

export function isBlockingConsoleError(value) {
  return BLOCKING_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(String(value || '')))
    || isRuntimeExceptionFinding(value);
}

// A failed subresource is only the app's defect when the app is the one
// serving it. A third-party host 403/429ing the sandbox (stock-photo CDNs do)
// must not fail the build (audit P1b). Without a known preview origin every
// failure stays blocking — fail closed.
export function isExternalResourceFailure(value, previewOrigin) {
  if (!previewOrigin) return false;
  const match = String(value || '').match(/(https?:\/\/\S+)\s*$/i);
  if (!match) return false;
  try { return new URL(match[1]).origin !== previewOrigin; } catch { return false; }
}

export function isEngineCrashFinding(value) {
  return /threw a runtime error|engine error frame/i.test(String(value || ''));
}

/**
 * The global pageerror/console listeners stay attached while QA runs its own
 * synthetic probes (form fills with fixture garbage, forced reloads). Fallout
 * from those probes is indistinguishable from real breakage in the blocking
 * buckets, which silently defeated the advisory demotion of the probes
 * themselves (audit P1f). Everything collected after the marks — the point
 * where synthetic interaction began — moves to advisory warnings, except a
 * runtime exception: a ReferenceError or TypeError thrown by clicking the
 * app's own control is the crash a user's click would hit, whatever QA typed
 * into the form first.
 */
export function demoteInteractionPhaseFindings(findings, marks = {}) {
  const moved = [];
  for (const key of ['pageErrors', 'consoleErrors']) {
    const list = findings?.[key];
    if (!Array.isArray(list)) continue;
    const from = Math.min(marks[key] ?? list.length, list.length);
    for (const entry of list.splice(from)) {
      if (isRuntimeExceptionFinding(entry)) list.push(`${entry} (thrown while interacting with the app)`);
      else moved.push(`during synthetic interaction probe: ${entry}`);
    }
  }
  if (moved.length > 0) (findings.interactionWarnings ||= []).push(...moved);
  return findings;
}

// The audits themselves can crash (detached frame, destroyed context, OOM in
// page.evaluate). That is QA infrastructure failing, not the app — filing it
// as an app defect sent the repair model chasing nonexistent bugs (audit P1e).
const AUDIT_INFRA_FAILURE_RE = /^(?:content|hydration) audit failed at /i;

export function summarizeBrowserRuntimeFindings(findings) {
  const pageErrors = (findings?.pageErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const allConsoleErrors = (findings?.consoleErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .filter((value) => !IGNORED_CONSOLE_ERROR_PATTERNS.some((pattern) => pattern.test(value)));
  const consoleErrors = allConsoleErrors.filter(isBlockingConsoleError);
  const advisoryConsoleErrors = allConsoleErrors.filter((value) => !isBlockingConsoleError(value));

  const allResourceErrors = (findings?.resourceErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const resourceErrors = allResourceErrors
    .filter((value) => !isExternalResourceFailure(value, findings?.previewOrigin));
  const externalResourceErrors = allResourceErrors
    .filter((value) => isExternalResourceFailure(value, findings?.previewOrigin));
  const routeErrors = (findings?.routeErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const linkErrors = (findings?.linkErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const allContentErrors = (findings?.contentErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const contentErrors = allContentErrors.filter((value) => !AUDIT_INFRA_FAILURE_RE.test(value));
  const engineCrashErrors = (findings?.engineCrashErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const intentErrors = (findings?.intentErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const seoErrors = (findings?.seoErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const structureErrors = (findings?.structureErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const a11yErrors = (findings?.a11yErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const jsonLdErrors = (findings?.jsonLdErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const contrastErrors = (findings?.contrastErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const layoutErrors = (findings?.layoutErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const allInteractionErrors = (findings?.interactionErrors || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const interactionErrors = allInteractionErrors.filter((value) => !AUDIT_INFRA_FAILURE_RE.test(value));
  const auditInfraErrors = [
    ...allContentErrors.filter((value) => AUDIT_INFRA_FAILURE_RE.test(value)),
    ...allInteractionErrors.filter((value) => AUDIT_INFRA_FAILURE_RE.test(value)),
  ];
  const interactionWarnings = (findings?.interactionWarnings || [])
    .map((value) => String(value || '').trim())
    .filter(Boolean);
  const viewportOverflowErrors = layoutErrors.filter((error) => (
    /^(?:mobile|tablet) (?:horizontal overflow|clipped content|clipped control)\b/i.test(error)
  ));
  const viewportOverflowEvidence = prioritizeViewportOverflowEvidence(viewportOverflowErrors);

  // ── Hard gates ─────────────────────────────────────────────────────
  // The user's app does not work in the browser. Real production breakage:
  // JS crashes, 5xx routes, 404 assets, blank page. Fail QA so the build
  // doesn't ship with a broken preview.
  if (interactionErrors.length > 0) {
    const layoutEvidence = viewportOverflowEvidence.slice(0, 2);
    const contentEvidence = uniqueStrings(contentErrors)
      .slice(0, 2)
      .map((err) => err.slice(0, 1_000));
    const interactionEvidence = uniqueStrings(interactionErrors)
      .slice(0, Math.max(1, 8 - contentEvidence.length - layoutEvidence.length))
      .map((err) => err.slice(0, 1_000));
    return {
      ok: false,
      reason: 'browser-interaction-error',
      // Interaction checks run after content and responsive measurements.
      // Preserve those already-known defects so one bounded repair can address
      // the real rendering cause instead of acting on the interaction symptom.
      evidence: [...interactionEvidence, ...contentEvidence, ...layoutEvidence].join('\n'),
    };
  }

  if (engineCrashErrors.length > 0) {
    return {
      ok: false,
      reason: 'browser-engine-crash',
      evidence: uniqueStrings(engineCrashErrors).slice(0, 3).map((err) => err.slice(0, 1_000)).join('\n'),
    };
  }

  const errors = uniqueStrings([...pageErrors, ...consoleErrors]).slice(0, 3);
  if (errors.length > 0) {
    const runtimeEvidence = errors.map((err) => err.slice(0, 2_000));
    // Whether the page still rendered decides how an unrepaired runtime
    // error is delivered (build/partialSuccess.js): keep the blank-content
    // finding beside the error instead of letting the error hide it.
    const contentEvidence = uniqueStrings(contentErrors).slice(0, 2).map((err) => err.slice(0, 1_000));
    const layoutEvidence = viewportOverflowEvidence;
    return {
      ok: false,
      reason: 'browser-runtime-error',
      // Hydration diffs name the mismatched component/attribute after the
      // generic React preamble. Preserve enough evidence for deterministic
      // repair and the model instead of truncating before the useful part.
      // The same browser pass has already measured responsive hard gates, so
      // include them now instead of forcing a second repair turn to discover
      // defects that were known during the first turn.
      evidence: [...runtimeEvidence, ...contentEvidence, ...layoutEvidence].join('\n'),
    };
  }

  if (routeErrors.length > 0) {
    return {
      ok: false,
      reason: 'browser-route-error',
      evidence: uniqueStrings(routeErrors).slice(0, 8).map((err) => err.slice(0, 240)).join('\n'),
    };
  }

  if (resourceErrors.length > 0) {
    return {
      ok: false,
      reason: 'browser-resource-error',
      evidence: uniqueStrings(resourceErrors).slice(0, 8).map((err) => err.slice(0, 240)).join('\n'),
    };
  }

  if (contentErrors.length > 0) {
    return {
      ok: false,
      reason: 'browser-content-error',
      evidence: uniqueStrings(contentErrors).slice(0, 8).map((err) => err.slice(0, 240)).join('\n'),
    };
  }

  if (viewportOverflowErrors.length > 0) {
    return {
      ok: false,
      reason: 'browser-layout-quality-error',
      evidence: viewportOverflowEvidence.join('\n'),
    };
  }

  // ── Soft gates ─────────────────────────────────────────────────────
  // The app loads and runs. Apart from concrete viewport overflow handled
  // above, these are quality / completeness signals
  // that produced ~100% false-positive failures in our overnight sweep
  // — every smoke run wrote a working app and got rejected for missing
  // schema.org tags, "intent mismatch" against a heuristic-generated
  // expectation, or under-color-contrast WCAG nits. Demote to warnings.
  // The build still ships; the UI can surface these as suggestions.
  const softWarnings = [];
  const collectSoft = (code, list) => {
    if (list.length === 0) return;
    softWarnings.push({
      code,
      evidence: uniqueStrings(list).slice(0, 8).map((e) => e.slice(0, 240)).join('\n'),
    });
  };
  collectSoft('browser-link-error', linkErrors);
  collectSoft('browser-interaction-unverified', interactionWarnings);
  collectSoft('browser-intent-mismatch', intentErrors);
  collectSoft('browser-layout-quality-error', layoutErrors.filter((error) => (
    !viewportOverflowErrors.includes(error)
  )));
  collectSoft('browser-seo-error', seoErrors);
  collectSoft('browser-structure-error', structureErrors);
  collectSoft('browser-a11y-error', a11yErrors);
  collectSoft('browser-jsonld-error', jsonLdErrors);
  collectSoft('browser-contrast-error', contrastErrors);
  collectSoft('browser-console-error', advisoryConsoleErrors);
  collectSoft('browser-external-resource-error', externalResourceErrors);
  collectSoft('browser-audit-infra-error', auditInfraErrors);

  return softWarnings.length > 0 ? { ok: true, warnings: softWarnings } : { ok: true };
}

export function uniqueStrings(values) {
  return [...new Set(values)];
}


export function prioritizeViewportOverflowEvidence(errors) {
  const unique = uniqueStrings(errors);
  const summaries = unique.filter((error) => (
    /^(?:mobile|tablet) horizontal overflow\b/i.test(error)
  ));
  const details = unique.filter((error) => !summaries.includes(error));
  return [...summaries, ...details].slice(0, 8).map((error) => error.slice(0, 500));
}
