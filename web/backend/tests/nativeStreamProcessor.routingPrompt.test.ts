import { describe, expect, it } from 'vitest';

import { qaFailuresForRouting, routingPromptForBuild } from '../agent/nativeStreamProcessor.js';
import { classifyAutoBuild } from '../services/autoModelRouter.js';

describe('qaFailures routing signal', () => {
  it('counts only the previous build, not every failure the session ever had (H1)', () => {
    // Five snapshots across the session's history, but the last build passed
    // QA cleanly on its first try — nothing about it warrants escalation.
    const session = {
      qaFailedCandidates: [{}, {}, {}, {}, {}],
      lastBuildOutcome: { status: 'completed', qaFailures: 0 },
    };
    expect(qaFailuresForRouting(session)).toBe(0);
  });

  it('escalates on a previous build that failed QA repeatedly', () => {
    expect(qaFailuresForRouting({
      lastBuildOutcome: { status: 'completed', qaFailures: 2 },
    })).toBe(2);
    expect(qaFailuresForRouting({
      lastBuildOutcome: { status: 'failed', qaFailures: 1 },
    })).toBe(2);
  });

  it('treats a non-QA failure as a single strike and a fresh session as zero', () => {
    expect(qaFailuresForRouting({ lastBuildOutcome: { status: 'failed' } })).toBe(1);
    expect(qaFailuresForRouting({})).toBe(0);
    expect(qaFailuresForRouting({ lastBuildOutcome: null })).toBe(0);
  });
});

describe('native build routing prompt', () => {
  it('classifies an initial build from the user request rather than generated-plan negations', () => {
    const originalPrompt = 'Build a polished responsive personal task board with three columns and a mobile layout.';
    const generatedPlan = `Build this project. Follow the approved plan exactly.
Backend Requirements: None - no server-side auth, database, or API required.`;
    const routingPrompt = routingPromptForBuild({
      prompt: generatedPlan,
      session: { originalPrompt },
      isFollowUp: false,
    });

    expect(routingPrompt).toBe(originalPrompt);
    expect(classifyAutoBuild({ prompt: routingPrompt })).toMatchObject({
      tier: 'mid',
      reason: 'visual-build',
    });
    expect(classifyAutoBuild({ prompt: generatedPlan })).toMatchObject({
      tier: 'best',
      reason: 'initial-complex-build',
    });
  });

  it('uses the latest instruction for follow-up routing', () => {
    const enrichedPrompt = 'Enriched agent context mentioning OAuth, Stripe, database, backend, API, and RBAC.';
    const latestUserPrompt = 'Make the existing heading easier to read on mobile.';
    const routingPrompt = routingPromptForBuild({
      prompt: enrichedPrompt,
      session: {
        originalPrompt: 'Build a landing page.',
        lastFollowUpPrompt: latestUserPrompt,
      },
      isFollowUp: true,
    });

    expect(routingPrompt).toBe(latestUserPrompt);
    expect(classifyAutoBuild({ prompt: routingPrompt, isFollowUp: true })).toMatchObject({
      tier: 'mid',
      reason: 'visual-follow-up',
    });
    expect(classifyAutoBuild({ prompt: enrichedPrompt, isFollowUp: true })).toMatchObject({
      tier: 'best',
      reason: 'complex-follow-up',
    });
  });

  it('falls back to the supplied prompt when no stored follow-up exists', () => {
    expect(routingPromptForBuild({
      prompt: 'Add OAuth and Stripe billing.',
      session: { originalPrompt: 'Build a landing page.' },
      isFollowUp: true,
    })).toBe('Add OAuth and Stripe billing.');
  });
});
