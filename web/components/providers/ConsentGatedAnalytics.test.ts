import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const SOURCE = readFileSync(join(__dirname, 'ConsentGatedAnalytics.tsx'), 'utf-8');
const LAYOUT = readFileSync(join(__dirname, '..', '..', 'app', 'layout.tsx'), 'utf-8');

describe('ConsentGatedAnalytics source contract', () => {
  it('gates analytics behind local consent and Global Privacy Control', () => {
    expect(SOURCE).toMatch(/codebase\.analytics\.consent\.v1/);
    expect(SOURCE).toMatch(/globalPrivacyControl/);
    expect(SOURCE).toMatch(/consent !== 'granted'/);
    expect(SOURCE).toMatch(/No ads\/cookies\/IDs\/fingerprinting/);
    expect(SOURCE).toMatch(/width: 'min\(420px, calc\(100vw - 32px\)\)'/);
  });

  it('records launch funnel events only through the first-party Convex mutation', () => {
    expect(SOURCE).toMatch(/api\.marketingAnalytics\.record/);
    expect(SOURCE).toMatch(/page_view/);
    expect(SOURCE).toMatch(/cta_click/);
    expect(SOURCE).toMatch(/pricing_conversion/);
    expect(SOURCE).toMatch(/referral_visit/);
    expect(SOURCE).toMatch(/signup_attribution/);
  });

  it('mounts at the root under Suspense', () => {
    expect(LAYOUT).toMatch(/ConsentGatedAnalytics/);
    expect(LAYOUT).toMatch(/<Suspense fallback=\{null\}>/);
  });

  it('keeps the first-run prompt clear of the workspace composer', () => {
    expect(SOURCE).toMatch(/pathname\.startsWith\('\/workspace'\)/);
    expect(SOURCE).toMatch(/!pathname\.startsWith\('\/workspace'\)/);
    expect(SOURCE).toMatch(/position: 'fixed'/);
  });
});
