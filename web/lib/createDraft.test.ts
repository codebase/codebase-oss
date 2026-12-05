import { describe, expect, it } from 'vitest';
import {
  buildCreateAgentPrompt,
  createHandoffStorageKey,
  resolveCreateStartingPointPin,
  createStartingPointById,
  parseCreateHandoff,
} from './createDraft';

describe('Create draft handoff', () => {
  it('carries the Type and Look choices without changing the user brief', () => {
    const prompt = buildCreateAgentPrompt(
      'A calm habit tracker',
      'crisp',
      'web-app',
    );

    expect(prompt.startsWith('A calm habit tracker\n\n')).toBe(true);
    expect(prompt).toContain('Starting point: Web app.');
    expect(prompt).toContain('crisp product aesthetic');
    expect(prompt).toContain('responsive on desktop and mobile');
  });

  // Regression: these instructions used to be appended to every brief, which
  // told the agent not to build what the brief asked for. A brief requesting
  // accounts or persistence came back as a mock, and the same prompt behaved
  // differently on /create than in the workspace.
  it('never narrows the build away from what the brief asked for', () => {
    const prompt = buildCreateAgentPrompt(
      'A shared shopping list that saves between visits and lets my family log in',
      'auto',
      'blank',
    );

    expect(prompt).not.toContain('frontend draft');
    expect(prompt).not.toContain('mocked local data');
    expect(prompt).not.toContain('Do not add a backend');
    expect(prompt).not.toContain('authentication, payments, or external services');
  });

  it('maps user-facing starting points to internal scaffolds', () => {
    expect(createStartingPointById('game').scaffoldId).toBe('scaffold-game');
    expect(createStartingPointById('base-app').scaffoldId).toBe('scaffold-base');
    expect(createStartingPointById('base-app').recipe).toBe('social');
    expect(createStartingPointById('game').recipe).toBeUndefined();
  });

  // Blank is described as "Let the brief determine the structure", and any
  // non-null scaffoldId is pinned via set-scaffold before the build starts —
  // so naming one here would stop the backend resolving from the brief.
  it('pins no scaffold for the Blank starting point', () => {
    expect(createStartingPointById('blank').scaffoldId).toBeNull();
  });

  it('lets explicit frontend technology override a generic product starting point', () => {
    expect(resolveCreateStartingPointPin(
      'Build this in vanilla JavaScript, HTML, and CSS. Do not use React.',
      'web-app',
    )).toBeNull();
    expect(resolveCreateStartingPointPin('Use Svelte 5 and TypeScript.', 'dashboard')).toBeNull();
    expect(resolveCreateStartingPointPin('Use Next.js App Router.', 'store')).toBeNull();
  });

  it('keeps generic defaults and specialized starter capabilities pinned', () => {
    expect(resolveCreateStartingPointPin('A calm habit coach.', 'web-app')).toBe('scaffold-next');
    expect(resolveCreateStartingPointPin('A vanilla browser game.', 'game')).toBe('scaffold-game');
    expect(resolveCreateStartingPointPin('A React community app on Base.', 'base-app'))
      .toBe('scaffold-base');
  });

  it('round-trips a valid private session-storage handoff', () => {
    const handoff = {
      version: 1 as const,
      brief: 'A tiny app',
      agentPrompt: 'Build the tiny app',
      lookId: 'auto' as const,
      startingPointId: 'web-app' as const,
      scaffoldId: 'scaffold-next',
      recipe: null,
      modelId: null,
      attachments: [],
      createdAt: 42,
    };

    expect(createHandoffStorageKey('abc')).toBe('codebase-create-handoff:abc');
    expect(parseCreateHandoff(JSON.stringify(handoff))).toEqual(handoff);
    expect(parseCreateHandoff('not json')).toBeNull();
    expect(parseCreateHandoff(JSON.stringify({ version: 1 }))).toBeNull();
  });

  // A null scaffoldId is the Blank default, so rejecting it here would discard
  // the entire handoff — brief and attachments included — and land the
  // workspace on an empty prompt with nothing to build.
  it('accepts a handoff that pins no scaffold', () => {
    const blankHandoff = {
      version: 1 as const,
      brief: 'A tiny app',
      agentPrompt: 'Build the tiny app',
      lookId: 'auto' as const,
      startingPointId: 'blank' as const,
      scaffoldId: null,
      recipe: null,
      modelId: null,
      attachments: [],
      createdAt: 42,
    };

    expect(parseCreateHandoff(JSON.stringify(blankHandoff))).toEqual(blankHandoff);
  });

  it('carries the Base recipe with its pin and normalizes one written before recipes existed', () => {
    const base = {
      version: 1 as const,
      brief: 'A GM wall',
      agentPrompt: 'Build the GM wall',
      lookId: 'auto' as const,
      startingPointId: 'base-app' as const,
      scaffoldId: 'scaffold-base',
      modelId: null,
      attachments: [],
      createdAt: 42,
    };

    expect(parseCreateHandoff(JSON.stringify({ ...base, recipe: 'social' }))?.recipe).toBe('social');
    expect(parseCreateHandoff(JSON.stringify(base))?.recipe).toBeNull();
  });

  it('carries a chosen model and normalizes one written by an older build', () => {
    const base = {
      version: 1 as const,
      brief: 'A tiny app',
      agentPrompt: 'Build the tiny app',
      lookId: 'auto' as const,
      startingPointId: 'blank' as const,
      scaffoldId: null,
      attachments: [],
      createdAt: 42,
    };

    expect(parseCreateHandoff(JSON.stringify({ ...base, modelId: 'glm-5.2' }))?.modelId)
      .toBe('glm-5.2');
    // A handoff already in sessionStorage from before the field existed must
    // still parse — dropping it would strand the brief and its attachments.
    expect(parseCreateHandoff(JSON.stringify(base))?.modelId).toBeNull();
    expect(parseCreateHandoff(JSON.stringify(base))?.brief).toBe('A tiny app');
  });
});
