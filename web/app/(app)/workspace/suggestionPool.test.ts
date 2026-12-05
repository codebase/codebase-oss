import { describe, expect, it } from 'vitest';
import { labelFromPrompt } from './suggestionPool';

describe('labelFromPrompt', () => {
  it('strips the "Build a …" lead-in the curated prompts share', () => {
    expect(labelFromPrompt('Build a pricing page with three tiers')).toMatch(/^Pricing page/);
    expect(labelFromPrompt('Create an expense tracker')).toBe('Expense tracker');
  });

  // Regression: a fixed four-word cut turned imperative skill prompts into
  // sentence fragments that read as complete phrases. "Set up auth with" told
  // the user nothing and looked like the whole label.
  it('marks a clipped label as clipped', () => {
    const label = labelFromPrompt('Set up auth with GitHub OAuth and magic link sign-in');

    expect(label.endsWith('…')).toBe(true);
    expect(label).not.toBe('Set up auth with');
    expect(label.startsWith('Set up auth with')).toBe(true);
  });

  it('leaves a short prompt whole and unmarked', () => {
    const label = labelFromPrompt('Pomodoro timer');

    expect(label).toBe('Pomodoro timer');
    expect(label.endsWith('…')).toBe(false);
  });

  it('drops a trailing sub-clause rather than clipping mid-clause', () => {
    expect(labelFromPrompt('A to-do list app, saved to localStorage')).toBe('A to-do list app');
  });

  it('capitalizes and stays short enough to keep four chips on one row', () => {
    for (const prompt of [
      'Add a passkey/WebAuthn login flow',
      'Build a one-page SaaS landing page with a hero and three feature highlights',
      'Set up auth with GitHub OAuth and magic link sign-in',
    ]) {
      const label = labelFromPrompt(prompt);
      expect(label[0]).toBe(label[0]!.toUpperCase());
      expect(label.length).toBeLessThanOrEqual(32);
    }
  });

  // A single long token used to exhaust the character budget on its own and
  // leave a label that named nothing — "Add a…" for a passkey login flow.
  it('never clips down to a stub that names nothing', () => {
    const label = labelFromPrompt('Add a passkey/WebAuthn login flow');

    expect(label).not.toBe('Add a…');
    expect(label).toContain('passkey/WebAuthn');
    // At least three words survive regardless of how long they are.
    expect(label.replace('…', '').split(/\s+/).length).toBeGreaterThanOrEqual(3);
  });
});
