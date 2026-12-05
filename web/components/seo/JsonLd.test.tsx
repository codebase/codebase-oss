// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from '@testing-library/react';
import { JsonLd } from './JsonLd';

describe('JsonLd', () => {
  it('emits a script tag with application/ld+json', () => {
    const { container } = render(
      <JsonLd schemas={{ '@context': 'https://schema.org', '@type': 'Organization', name: 'Codebase' }} />
    );
    const script = container.querySelector('script[type="application/ld+json"]');
    expect(script).not.toBeNull();
  });

  it('serializes a single schema as an object (not wrapped in array)', () => {
    const schema = { '@context': 'https://schema.org', '@type': 'Organization', name: 'Codebase' };
    const { container } = render(<JsonLd schemas={schema} />);
    const script = container.querySelector('script[type="application/ld+json"]');
    const text = script?.textContent ?? '';
    const parsed = JSON.parse(text.replace(/\\u003c/g, '<'));
    expect(parsed['@type']).toBe('Organization');
    expect(Array.isArray(parsed)).toBe(false);
  });

  it('serializes multiple schemas as an array', () => {
    const schemas = [
      { '@context': 'https://schema.org', '@type': 'Organization' },
      { '@context': 'https://schema.org', '@type': 'WebSite' },
    ];
    const { container } = render(<JsonLd schemas={schemas} />);
    const script = container.querySelector('script[type="application/ld+json"]');
    const text = script?.textContent ?? '';
    const parsed = JSON.parse(text.replace(/\\u003c/g, '<'));
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed).toHaveLength(2);
  });

  it('escapes script-closing sequences in the rendered markup', () => {
    const { container } = render(
      <JsonLd
        schemas={{ '@context': 'https://schema.org', '@type': 'Article', description: '</script><x>' }}
      />
    );
    const script = container.querySelector('script[type="application/ld+json"]');
    // The rendered markup of the script tag must not contain a literal
    // '</script>' sequence — if it did, an HTML parser could terminate
    // the script early. innerHTML reflects the serialized DOM.
    const raw = script?.innerHTML ?? '';
    expect(raw.includes('</script>')).toBe(false);
    // And the stringified JSON, when parsed, still round-trips the value.
    const parsed = JSON.parse(raw);
    expect(parsed.description).toBe('</script><x>');
  });

  it('renders nothing when schemas is empty', () => {
    const { container } = render(<JsonLd schemas={[]} />);
    expect(container.querySelector('script')).toBeNull();
  });

  it('accepts a custom id', () => {
    const { container } = render(
      <JsonLd
        id="org-schema"
        schemas={{ '@context': 'https://schema.org', '@type': 'Organization' }}
      />
    );
    expect(container.querySelector('script#org-schema')).not.toBeNull();
  });
});
