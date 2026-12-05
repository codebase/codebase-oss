import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { AUTO_MODELS, D4F_CAPACITY_OVERFLOW_MODELS } from '../services/autoModelRouter.js';
import { PROVIDER_FALLBACKS } from '../providers/registry.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const retailSource = readFileSync(path.join(here, '../../convex/modelRetailPricing.ts'), 'utf8');

// One currency (audit §4): every model Codebase Auto can route to must carry a
// seeded retail rate, or it bills at the bare wholesale floor under the "Auto"
// label and the pricing page's per-model credits are wrong.
function autoRoutableModels(): string[] {
  const primaries = [...Object.values(AUTO_MODELS), ...D4F_CAPACITY_OVERFLOW_MODELS];
  const reachable = new Set<string>(primaries);
  const providerOf: Record<string, string> = { q27fp8: 'codebase-qwen', d4f: 'codebase', 'deepseek-v4-pro': 'deepseek' };
  const queue = primaries.map((id) => providerOf[id]).filter(Boolean) as string[];
  const seen = new Set<string>();
  while (queue.length) {
    const provider = queue.shift()!;
    if (seen.has(provider)) continue;
    seen.add(provider);
    for (const hop of (PROVIDER_FALLBACKS as Record<string, Array<{ provider: string; model: string }>>)[provider] ?? []) {
      reachable.add(hop.model);
      queue.push(hop.provider);
    }
  }
  return [...reachable];
}

describe('Auto retail coverage', () => {
  it('seeds a retail row for every model Auto can route or fall back to', () => {
    const missing = autoRoutableModels().filter((id) => !retailSource.includes(`modelId: "${id}"`));
    expect(missing).toEqual([]);
  });

  it('prices a typical Auto build at about 140 credits', () => {
    const row = retailSource.match(/modelId: "d4f",\s*retailInputPerMtok: ([\d.]+), retailOutputPerMtok: ([\d.]+)/);
    expect(row).not.toBeNull();
    const dollars = 0.2 * Number(row![1]) + 0.02 * Number(row![2]);
    expect(Math.round(dollars * 1000)).toBe(140);
  });
});
