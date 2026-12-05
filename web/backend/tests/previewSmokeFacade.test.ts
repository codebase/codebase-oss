/**
 * Characterization: the previewSmokeTest.js facade keeps its public surface
 * (names and arities) while its implementation moves into agent/previewSmoke/.
 */
import { describe, it, expect } from 'vitest';

// @ts-expect-error — plain JS module
import * as previewSmoke from '../agent/previewSmokeTest.js';

const EXPECTED_EXPORT_ARITIES: Record<string, number> = {
  browserAuditPlan: 0,
  collectContentErrors: 2,
  collectHydrationErrors: 2,
  collectResponsiveViewportErrors: 4,
  demoteInteractionPhaseFindings: 1,
  exerciseDeliveryCoreInteraction: 1,
  exerciseSupportedPreviewInteractions: 2,
  expectedCapabilitiesFromIntent: 0,
  findRenderedErrorText: 0,
  findVisibleTextThroughSafeNavigation: 2,
  inspectFixedDialogActionReachability: 1,
  isActionableBrowserConsoleMessage: 2,
  isBlockingConsoleError: 1,
  isDestroyedContextTransitionError: 1,
  isEngineCrashFinding: 1,
  isExternalResourceFailure: 2,
  isGameIntent: 0,
  isLikelyCanvasEngineErrorFrame: 0,
  isLikelyLeakedRenderedValue: 1,
  isLikelyRenderedStubText: 1,
  isSameDocumentHashRoute: 2,
  previewCapabilitiesFromSession: 0,
  previewIntentFromSession: 0,
  resolveSmokeTimeoutResult: 0,
  samePreviewOriginUrl: 2,
  selectDivergentCalendarTimezone: 0,
  smokePreview: 1,
  smokePreviewInBrowser: 1,
  ssrfAllowPortForPreviewUrl: 1,
  summarizeBrowserRuntimeFindings: 1,
  summarizePreviewIntentFindings: 0,
  waitForPreviewInteractionTransition: 2,
};

describe('previewSmokeTest facade', () => {
  it('exports exactly the established function surface', () => {
    expect(Object.keys(previewSmoke).sort()).toEqual(Object.keys(EXPECTED_EXPORT_ARITIES).sort());
  });

  it('keeps every export a function with its established arity', () => {
    for (const [name, arity] of Object.entries(EXPECTED_EXPORT_ARITIES)) {
      expect(typeof previewSmoke[name], name).toBe('function');
      expect(previewSmoke[name].length, name).toBe(arity);
    }
  });
});
