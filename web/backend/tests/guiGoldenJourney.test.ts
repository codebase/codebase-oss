import { describe, expect, it } from 'vitest';

import {
  GOLDEN_GUI_CASES,
  GOLDEN_NIGHTLY_CASE_IDS,
  GOLDEN_RELEASE_CASE_IDS,
  compactResponsiveAudit,
  findProjectScaffoldId,
  parseGoldenJourneyArgs,
  validateGoldenJourneyReceipt,
} from '../scripts/gui-golden-journey.mjs';

describe('canonical GUI golden journey contract', () => {
  it('keeps the release gate cross-framework without duplicate React coverage', () => {
    expect(GOLDEN_GUI_CASES).toHaveLength(6);
    expect(GOLDEN_RELEASE_CASE_IDS).toHaveLength(3);
    expect(GOLDEN_NIGHTLY_CASE_IDS).toHaveLength(6);
    expect(new Set(GOLDEN_GUI_CASES.map((entry) => entry.id)).size).toBe(6);
    expect(GOLDEN_NIGHTLY_CASE_IDS).toEqual(GOLDEN_GUI_CASES.map((entry) => entry.id));
    expect(GOLDEN_RELEASE_CASE_IDS.every((id) => GOLDEN_NIGHTLY_CASE_IDS.includes(id))).toBe(true);
    expect(GOLDEN_RELEASE_CASE_IDS).toEqual([
      'react-contacts',
      'next-planner',
      'vanilla-workshops',
    ]);
    expect(GOLDEN_GUI_CASES.filter((entry) => entry.id.startsWith('react-'))).toHaveLength(3);
    expect(GOLDEN_GUI_CASES.some((entry) => entry.id.startsWith('vanilla-'))).toBe(true);
    for (const entry of GOLDEN_GUI_CASES) {
      expect(['Dashboard', 'Web app']).toContain(entry.startingPoint);
      expect(['scaffold-react', 'scaffold-next', 'scaffold-vanilla']).toContain(entry.expectedScaffoldId);
      expect(entry.modelId).toBe('d4f');
      expect(entry.modelLabel).toBe('Codebase Auto');
      expect(entry.prompt).toContain(entry.initialMarker);
      expect(entry.prompt).toContain(entry.primaryAction);
      expect(entry.prompt).toMatch(/accessible modal form/i);
      expect(entry.prompt).toMatch(/persist created .* across reloads in localStorage/i);
      expect(entry.followUp).toContain(entry.followUpMarker);
      expect(entry.cancelledMarker).not.toBe(entry.followUpMarker);
    }
  });

  it('reads the authoritative scaffold from the owned project listing', () => {
    expect(findProjectScaffoldId([
      { id: 'react-id', scaffoldId: 'scaffold-react' },
      { projectId: 'next-id', metadata: { scaffoldId: 'scaffold-next' } },
      { uuid: 'vanilla-id', scaffoldId: 'scaffold-vanilla' },
    ], 'next-id')).toBe('scaffold-next');
    expect(findProjectScaffoldId([], 'missing')).toBeNull();
  });

  it('parses an exact case without exposing the environment-only QA token in returned URLs', () => {
    const parsed = parseGoldenJourneyArgs([
      '--case', 'next-planner',
      '--base-url', 'https://dev.codebase.design/workspace/example?token=secret',
      '--qa-token-file', '/tmp/codebase-gui-key',
      '--build-timeout-ms', '12345',
    ], { CODEBASE_GUI_QA_TOKEN: 'qa-secret-value' });
    expect(parsed.selectedCase.id).toBe('next-planner');
    expect(parsed.baseUrl).toBe('https://dev.codebase.design');
    expect(parsed.qaToken).toBe('qa-secret-value');
    expect(parsed.qaTokenFile).toBe('/tmp/codebase-gui-key');
    expect(parsed.buildTimeoutMs).toBe(12345);
  });

  it('fails closed on an unknown case', () => {
    expect(() => parseGoldenJourneyArgs(['--case', 'unknown-case'], {}))
      .toThrow(/Unknown golden GUI case/);
  });

  it('rejects QA secrets passed through process arguments', () => {
    expect(() => parseGoldenJourneyArgs(['--qa-token', 'qa-secret-value'], {}))
      .toThrow(/never a process argument/);
  });

  it('requires every customer-visible journey stage before a receipt can pass', () => {
    const complete = {
      auth: { mode: 'storage-state', established: true, humanSession: true },
      questions: { observed: 1, answered: 1 },
      scaffoldPreviewObserved: true,
      primaryInteraction: { transitioned: true },
      primaryWorkflow: {
        verified: true,
        actions: ['primary-button:Add contact', 'primary-form-submit:Add contact', 'primary-reload-persisted'],
        deviceRoundTrip: { verified: true },
      },
      responsiveAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      followUp: { verified: true },
      followUpAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      reload: {
        restored: true,
        historyRestored: true,
        filesRestored: true,
        modelRestored: true,
      },
      cancel: { acknowledged: true, stable: true },
      timingsMs: { initialBuild: 299_999, followUp: 119_999 },
      executionTimeoutMs: { initialBuild: 900_000, followUp: 600_000 },
    };
    expect(validateGoldenJourneyReceipt(complete)).toEqual({ ok: true, failures: [] });
    expect(validateGoldenJourneyReceipt({
      ...complete,
      primaryInteraction: { transitioned: false },
      cancel: { acknowledged: true, stable: false },
    })).toEqual({
      ok: false,
      failures: [
        'primary action produced no measurable transition',
        'preview and source were not stable after cancellation',
      ],
    });
    expect(validateGoldenJourneyReceipt({
      ...complete,
      followUpAudit: { ok: false, viewports: [] },
    }).failures).toEqual([
      'follow-up damaged the responsive public preview',
      'primary action stopped working after the follow-up at one or more viewport sizes',
    ]);
    expect(validateGoldenJourneyReceipt({
      ...complete,
      primaryWorkflow: {
        ...complete.primaryWorkflow,
        deviceRoundTrip: { verified: false },
      },
    }).failures).toContain(
      'created record did not survive the workspace Mobile/Desktop remount',
    );
  });

  it('compacts the existing GUI audit without hiding post-follow-up failures', () => {
    const compact = compactResponsiveAudit({
      ok: false,
      errors: ['mobile overflow'],
      routes: ['https://example.test/'],
      interactionSettlement: { settled: false },
      viewports: [{
        name: 'mobile',
        rendered: true,
        overflowPx: 18,
        clippedControls: ['Add contact'],
        brokenImages: ['avatar.png'],
        interaction: { settled: false, dialogVisible: false },
      }],
    });

    expect(compact).toEqual({
      ok: false,
      errors: ['mobile overflow'],
      routesAudited: 1,
      interactionTransitioned: false,
      viewports: [{
        name: 'mobile',
        rendered: true,
        overflowPx: 18,
        clippedControls: 1,
        brokenImages: 1,
        interactionTransitioned: false,
        dialogVisible: false,
      }],
    });
  });

  it('does not count a modal-only interaction as a completed primary workflow', () => {
    const receipt = {
      auth: { mode: 'qa-session', established: true, humanSession: false },
      questions: { observed: 0, answered: 0 },
      scaffoldPreviewObserved: true,
      primaryInteraction: { transitioned: true },
      primaryWorkflow: {
        verified: false,
        actions: ['primary-button:Add contact'],
      },
      responsiveAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      followUp: { verified: true },
      followUpAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      reload: { restored: true, historyRestored: true, filesRestored: true, modelRestored: true },
      cancel: { acknowledged: true, stable: true },
      timingsMs: { initialBuild: 1, followUp: 1 },
      executionTimeoutMs: { initialBuild: 900_000, followUp: 600_000 },
    };
    expect(validateGoldenJourneyReceipt(receipt).failures).toEqual([
      'primary workflow did not create a visible record',
      'primary workflow form was not submitted',
      'created record did not survive preview reload',
    ]);
  });

  it('records slow journeys without converting correctness success into failure', () => {
    const receipt = {
      auth: { mode: 'qa-session', established: true, humanSession: false },
      questions: { observed: 0, answered: 0 },
      scaffoldPreviewObserved: true,
      primaryInteraction: { transitioned: true },
      primaryWorkflow: {
        verified: true,
        actions: ['primary-form-submit:Add contact', 'primary-reload-persisted'],
        deviceRoundTrip: { verified: true },
      },
      responsiveAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      followUp: { verified: true },
      followUpAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      reload: { restored: true, historyRestored: true, filesRestored: true, modelRestored: true },
      cancel: { acknowledged: true, stable: true },
      timingsMs: { initialBuild: 516_000, followUp: 210_000 },
      executionTimeoutMs: { initialBuild: 900_000, followUp: 600_000 },
    };
    expect(validateGoldenJourneyReceipt(receipt)).toEqual({ ok: true, failures: [] });
  });

  it('fails closed when latency evidence is missing without enforcing an arbitrary target', () => {
    const receipt = {
      auth: { mode: 'qa-session', established: true, humanSession: false },
      questions: { observed: 0, answered: 0 },
      scaffoldPreviewObserved: true,
      primaryInteraction: { transitioned: true },
      primaryWorkflow: {
        verified: true,
        actions: ['primary-form-submit:Add contact', 'primary-reload-persisted'],
        deviceRoundTrip: { verified: true },
      },
      responsiveAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      followUp: { verified: true },
      followUpAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      reload: { restored: true, historyRestored: true, filesRestored: true, modelRestored: true },
      cancel: { acknowledged: true, stable: true },
      timingsMs: {},
      executionTimeoutMs: { initialBuild: 900_000, followUp: 600_000 },
    };
    expect(validateGoldenJourneyReceipt(receipt).failures).toEqual([
      'initial build timing was not recorded',
      'follow-up timing was not recorded',
    ]);
  });

  it('does not let an expired stored session masquerade as real sign-in proof', () => {
    const receipt = {
      auth: { mode: 'storage-state', established: true, humanSession: false },
      questions: { observed: 0, answered: 0 },
      scaffoldPreviewObserved: true,
      primaryInteraction: { transitioned: true },
      primaryWorkflow: {
        verified: true,
        actions: ['primary-form-submit:Add contact', 'primary-reload-persisted'],
      },
      responsiveAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      followUp: { verified: true },
      followUpAudit: {
        ok: true,
        viewports: ['desktop', 'tablet', 'mobile'].map((name) => ({
          name,
          interactionTransitioned: true,
          dialogVisible: true,
        })),
      },
      reload: { restored: true, historyRestored: true, filesRestored: true, modelRestored: true },
      cancel: { acknowledged: true, stable: true },
      timingsMs: { initialBuild: 1, followUp: 1 },
      executionTimeoutMs: { initialBuild: 900_000, followUp: 600_000 },
    };
    expect(validateGoldenJourneyReceipt(receipt).failures).toContain(
      'stored browser state did not prove a real signed-in user',
    );
  });
});
