import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MAX_ADMISSION_CREDITS, MIN_BUILD_BUDGET, estimateBuildCredits } from '@/convex/credits';

const WEB_DIR = path.resolve(__dirname, '..', '..');

// Retail rates per million tokens as the production usage endpoint reported
// them on 2026-11-05: the default model, and the two premium models that a
// single $1 payment (200 credits) could not start.
const AUTO = { retailInputRate: 0.5, retailOutputRate: 2 };
const KIMI = { retailInputRate: 4.5, retailOutputRate: 22.5 };
const QWEN_LARGE = { retailInputRate: 3.165, retailOutputRate: 9.495 };

describe('build admission estimate', () => {
  it('asks a cheap model for the retail price of the minimum build budget', () => {
    const dollars = (MIN_BUILD_BUDGET.inputTokens * AUTO.retailInputRate + MIN_BUILD_BUDGET.outputTokens * AUTO.retailOutputRate) / 1_000_000;
    expect(estimateBuildCredits(AUTO)).toBe(Math.ceil(dollars * 1000));
    expect(estimateBuildCredits(AUTO)).toBe(35);
  });

  it('never asks for more than one agent payment grants', () => {
    expect(estimateBuildCredits(KIMI)).toBe(MAX_ADMISSION_CREDITS);
    expect(estimateBuildCredits(QWEN_LARGE)).toBe(MAX_ADMISSION_CREDITS);
    expect(estimateBuildCredits({ retailInputRate: 0, retailOutputRate: 0 })).toBe(1);
  });

  it('matches the credits the x402 gate grants per payment', () => {
    const gate = readFileSync(path.join(WEB_DIR, 'backend/middleware/x402Gate.js'), 'utf8');
    expect(gate).toContain(`creditsPerPayment: Number.isFinite(credits) && credits > 0 ? credits : ${MAX_ADMISSION_CREDITS}`);
  });
});
