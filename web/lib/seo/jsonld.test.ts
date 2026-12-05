import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
  article,
  breadcrumbList,
  creativeWork,
  faqPage,
  itemList,
  organization,
  productTemplate,
  webApplication,
  website,
} from './jsonld';

describe('jsonld factories', () => {
  const originalEnv = process.env.NEXT_PUBLIC_BASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = originalEnv;
  });

  it('organization has required schema fields', () => {
    const o = organization();
    expect(o['@context']).toBe('https://schema.org');
    expect(o['@type']).toBe('Organization');
    expect(o.url).toBe('https://codebase.design');
    expect(Array.isArray(o.sameAs)).toBe(true);
  });

  it('website emits a SearchAction', () => {
    const w = website();
    expect(w['@type']).toBe('WebSite');
    const action = w.potentialAction as Record<string, unknown>;
    expect(action['@type']).toBe('SearchAction');
    expect(action['query-input']).toBe('required name=search_term_string');
  });

  it('webApplication has a zero-price Offer by default', () => {
    const wa = webApplication();
    expect(wa['@type']).toBe('WebApplication');
    const offer = wa.offers as Record<string, unknown>;
    expect(offer.price).toBe('0');
    expect(offer.priceCurrency).toBe('USD');
  });

  it('webApplication accepts a custom price', () => {
    const wa = webApplication({ priceUsd: '29' });
    const offer = wa.offers as Record<string, unknown>;
    expect(offer.price).toBe('29');
  });

  it('breadcrumbList assigns sequential positions starting at 1', () => {
    const crumbs = breadcrumbList([
      { name: 'Templates', href: '/templates' },
      { name: 'Stripe Checkout', href: '/templates/stripe-checkout' },
    ]);
    const items = crumbs.itemListElement as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items[0]?.position).toBe(1);
    expect(items[1]?.position).toBe(2);
    expect(items[1]?.item).toBe('https://codebase.design/templates/stripe-checkout');
  });

  it('faqPage shapes questions under mainEntity', () => {
    const f = faqPage([{ question: 'Q?', answer: 'A.' }]);
    expect(f['@type']).toBe('FAQPage');
    const entities = f.mainEntity as Array<Record<string, unknown>>;
    expect(entities[0]?.['@type']).toBe('Question');
    expect((entities[0]?.acceptedAnswer as Record<string, unknown>)?.text).toBe('A.');
  });

  it('article mirrors datePublished to dateModified when omitted', () => {
    const a = article({
      title: 'Security',
      description: 'x',
      pathname: '/security',
      datePublished: '2026-01-01T00:00:00Z',
    });
    expect(a.dateModified).toBe('2026-01-01T00:00:00Z');
    expect(a.mainEntityOfPage).toBe('https://codebase.design/security');
  });

  it('creativeWork falls back to the default OG image', () => {
    const cw = creativeWork({
      name: 'Project',
      description: 'x',
      pathname: '/gallery/abc',
    });
    expect(cw.image).toBe('https://codebase.design/og-image.png');
  });

  it('productTemplate emits an Offer with zero price', () => {
    const p = productTemplate({
      name: 'Stripe Checkout',
      description: 'x',
      pathname: '/templates/stripe-checkout',
    });
    expect(p['@type']).toBe('Product');
    const offer = p.offers as Record<string, unknown>;
    expect(offer.price).toBe('0');
  });

  it('itemList reports numberOfItems matching input length', () => {
    const list = itemList({
      name: 'Templates',
      pathname: '/templates',
      items: [
        { name: 'A', href: '/templates/a' },
        { name: 'B', href: '/templates/b' },
        { name: 'C', href: '/templates/c' },
      ],
    });
    expect(list.numberOfItems).toBe(3);
    const els = list.itemListElement as Array<Record<string, unknown>>;
    expect(els).toHaveLength(3);
    expect(els[2]?.position).toBe(3);
  });
});
