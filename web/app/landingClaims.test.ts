import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// eslint-disable-next-line import/no-restricted-paths -- test-only: the registry is the source of truth for which models are pickable
import { getAllModels } from '@/backend/providers/registry.js';
import en from '@/i18n/messages/en.json';

const WEB_DIR = path.resolve(__dirname, '..');

type Model = { name: string; description?: string; providerName: string };

function strings(node: unknown): string[] {
  if (typeof node === 'string') return [node];
  if (Array.isArray(node)) return node.flatMap(strings);
  if (node && typeof node === 'object') {
    // themDetail describes competitors, where naming their vendors is the point.
    return Object.entries(node)
      .filter(([key]) => key !== 'themDetail')
      .flatMap(([, value]) => strings(value));
  }
  return [];
}

// The landing page may only name model families a visitor can actually pick.
// A provider hidden in registry.js is not selectable, so its brand is off-limits
// unless a visible model is built on it (Codebase Auto runs Qwen).
function unpickableBrands(): string[] {
  const visible = getAllModels({ includeUnavailable: true }) as Model[];
  const all = getAllModels({ includeUnavailable: true, includeHidden: true }) as Model[];
  const visibleText = visible.map((m) => `${m.providerName} ${m.name} ${m.description ?? ''}`).join(' ');
  const hiddenBrands = new Set(
    all
      .filter((m) => !visible.some((v) => v.providerName === m.providerName))
      .map((m) => m.providerName.split(/[\s(]/)[0]!),
  );
  if (hiddenBrands.has('Z.AI')) hiddenBrands.add('GLM');
  return [...hiddenBrands].filter((brand) => !visibleText.includes(brand));
}

describe('landing claims', () => {
  const marketing = en.marketing as Record<string, unknown>;
  const copy = [
    ...strings(marketing.features),
    ...strings(marketing.highlights),
    ...strings(marketing.hero),
  ].join('\n');
  const features = readFileSync(path.join(WEB_DIR, 'components/landing/Features.tsx'), 'utf8');

  it('names no provider a visitor cannot select', () => {
    const brands = unpickableBrands();
    expect(brands).toContain('Anthropic');
    for (const brand of brands) {
      expect(copy, brand).not.toContain(brand);
      expect(features, brand).not.toContain(brand);
    }
  });

  it('makes no provider-count or prompt-library claims', () => {
    expect(copy).not.toMatch(/\d+\+\s*(?:AI\s*)?providers/i);
    expect(copy).not.toMatch(/community prompts/i);
    expect(features).not.toMatch(/suffix: 'K\+'/);
    expect(features).not.toMatch(/labelKey: '(?:providers|prompts)'/);
  });
});
