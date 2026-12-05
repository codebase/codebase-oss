import { describe, expect, it } from 'vitest';
import { deployGate, deployTooltip } from './deployGate';

const ready = { anonymous: false, qaReady: true, billingReady: true, paidFeaturesAllowed: true };

describe('deployGate', () => {
  it('stays disabled until a build has passed', () => {
    expect(deployGate({ ...ready, qaReady: false })).toBe('disabled');
    expect(deployGate({ ...ready, qaReady: false, anonymous: true })).toBe('disabled');
  });

  it('asks an anonymous visitor to sign in, whatever billing says', () => {
    expect(deployGate({ ...ready, anonymous: true, billingReady: false, paidFeaturesAllowed: false })).toBe('sign-in');
  });

  it('explains the paid-plan gate to a free account instead of redirecting', () => {
    expect(deployGate({ ...ready, paidFeaturesAllowed: false })).toBe('upgrade');
  });

  it('waits for billing before deciding for a signed-in account', () => {
    expect(deployGate({ ...ready, billingReady: false })).toBe('disabled');
  });

  it('opens the deploy targets for a paid account', () => {
    expect(deployGate(ready)).toBe('open');
  });

  it('labels each gate with what the click will do', () => {
    expect(deployTooltip('sign-in', { qaReady: true, baseMode: false })).toMatch(/Sign in/);
    expect(deployTooltip('upgrade', { qaReady: true, baseMode: false })).toMatch(/paid plans/);
    expect(deployTooltip('disabled', { qaReady: false, baseMode: false })).toMatch(/successful build/);
    expect(deployTooltip('open', { qaReady: true, baseMode: true })).toBe('Publish to Base');
  });
});
