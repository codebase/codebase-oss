import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const source = read('../routes/inference.js');
const billing = read('../services/inferenceBilling.js');

describe('inference quota classification', () => {
  it('checks inference entitlement as inference and settles it in credits', () => {
    const preflights = source.match(/preflightInference\(\{ userId, model, apiKey: req\.apiKey, estimate \}\)/g) ?? [];
    const settlements = source.match(/settleInferenceCall\(\{/g) ?? [];

    expect(preflights).toHaveLength(2);
    expect(settlements).toHaveLength(2);
    expect(billing).toContain("checkBuildAllowed(userId, model, { usageKind: 'inference' })");
  });
});
