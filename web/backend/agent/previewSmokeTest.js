/**
 * Preview Smoke Test (P0-5)
 *
 * After the preview health probe passes (server returns 2xx/3xx/4xx),
 * we still don't know if the page actually renders. The HTTP layer can
 * be alive while React/Vite/Next throws on first render. This smoke
 * test pulls the HTML and looks for two failure signatures:
 *   1) Server-side render error markup ("Error occurred prerendering",
 *      "TypeError: ...", "<title>500: Internal Server Error</title>").
 *   2) Empty body — no <body> children, no detectable app root, often
 *      a sign of a hydration crash that left a blank page.
 *
 * The browser smoke test adds the missing runtime layer: execute the
 * preview in Chromium and fail on page-level JavaScript errors.
 *
 * This file is the stable public entry point; the implementation lives in
 * ./previewSmoke/ and every export below keeps its established name.
 */

export {
  demoteInteractionPhaseFindings,
  isBlockingConsoleError,
  isEngineCrashFinding,
  isExternalResourceFailure,
  summarizeBrowserRuntimeFindings,
} from './qa/gates.js';

export { smokePreview } from './previewSmoke/httpSmoke.js';
export {
  browserAuditPlan,
  expectedCapabilitiesFromIntent,
  isGameIntent,
  isLikelyCanvasEngineErrorFrame,
  previewCapabilitiesFromSession,
  previewIntentFromSession,
  summarizePreviewIntentFindings,
} from './previewSmoke/intent.js';
export { collectResponsiveViewportErrors } from './previewSmoke/visualAudits.js';
export {
  collectContentErrors,
  collectHydrationErrors,
  findRenderedErrorText,
  isLikelyLeakedRenderedValue,
  isLikelyRenderedStubText,
} from './previewSmoke/pageAudits.js';
export {
  findVisibleTextThroughSafeNavigation,
  inspectFixedDialogActionReachability,
} from './previewSmoke/safeCreateWorkflow.js';
export {
  exerciseDeliveryCoreInteraction,
  exerciseSupportedPreviewInteractions,
  isDestroyedContextTransitionError,
  waitForPreviewInteractionTransition,
} from './previewSmoke/interactions.js';
export {
  isActionableBrowserConsoleMessage,
  isSameDocumentHashRoute,
  resolveSmokeTimeoutResult,
  samePreviewOriginUrl,
  selectDivergentCalendarTimezone,
  smokePreviewInBrowser,
  ssrfAllowPortForPreviewUrl,
} from './previewSmoke/browserSmoke.js';
