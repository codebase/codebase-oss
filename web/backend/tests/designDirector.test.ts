import { describe, it, expect } from 'vitest';
import { pickDirection, renderDirectionSection, directionAntiPatterns } from '../agent/design/designDirector.js';

describe('designDirector', () => {
  it('matches common briefs to a sensible industry direction', () => {
    const cases: Array<[string, RegExp]> = [
      ['build a landing page for my SaaS', /SaaS/i],
      ['create a portfolio site for a photographer', /portfolio/i],
      ['fintech dashboard with real-time charts', /financial|dashboard/i],
      ['an ecommerce store for luxury watches', /luxury|e-commerce/i],
      ['make me a blog', /blog|magazine/i],
    ];
    for (const [brief, expected] of cases) {
      const d = pickDirection(brief, {});
      expect(d, `expected a direction for: ${brief}`).toBeTruthy();
      expect(d!.category.category).toMatch(expected);
    }
  });

  it('returns null for non-UI or unrecognized briefs', () => {
    expect(pickDirection('build a REST api for todos', { scaffoldId: 'scaffold-api' })).toBeNull();
    expect(pickDirection('', {})).toBeNull();
    expect(pickDirection('asdfqwer zxcv', {})).toBeNull();
  });

  it('renders a concrete, network-safe direction block', () => {
    const d = pickDirection('an ecommerce store for luxury watches', {});
    const block = renderDirectionSection(d);
    expect(block).toContain('Design direction');
    expect(block).toMatch(/Palette/);
    expect(block).toMatch(/Avoid for this category/);
    // Fonts must be self-hosted — never leak a live Google Fonts URL into a
    // build whose preview has no outbound font network.
    expect(block).not.toMatch(/fonts\.googleapis\.com/);
    expect(block).not.toContain('frontend-design skill');
  });

  it('gives scaffold-specific font guidance', () => {
    const next = renderDirectionSection(pickDirection('an ecommerce store for luxury watches', { scaffoldId: 'scaffold-next' }));
    expect(next).toContain('`next/font/local` only if the font files already exist');
    const vite = renderDirectionSection(pickDirection('an ecommerce store for luxury watches', { scaffoldId: 'scaffold-react' }));
    expect(vite).not.toContain('next/font');
    expect(vite).toContain('a local `@font-face` only if the font files already exist');
  });

  it('renders nothing for a null direction', () => {
    expect(renderDirectionSection(null)).toBe('');
    expect(directionAntiPatterns(null)).toBe('');
  });

  it('exposes the matched anti-patterns for downstream enforcement', () => {
    const d = pickDirection('B2B service marketing site for enterprise', {});
    if (d) expect(typeof directionAntiPatterns(d)).toBe('string');
  });
});
