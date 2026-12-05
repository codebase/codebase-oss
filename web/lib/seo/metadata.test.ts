import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { buildMetadata } from './metadata';

describe('buildMetadata', () => {
  const originalEnv = process.env.NEXT_PUBLIC_BASE_URL;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = 'https://codebase.design';
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_BASE_URL = originalEnv;
  });

  it('returns the site name suffix appended by default', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'Plans and pricing.',
      pathname: '/pricing',
    });
    expect(m.title).toBe('Pricing — Codebase');
  });

  it('suppresses suffix when requested', () => {
    const m = buildMetadata({
      title: 'Codebase — AI App Builder',
      description: 'x',
      pathname: '/',
      suppressSuffix: true,
    });
    expect(m.title).toBe('Codebase — AI App Builder');
  });

  it('emits canonical URL matching the pathname', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
    });
    expect(m.alternates?.canonical).toBe('https://codebase.design/pricing');
  });

  it('emits en-US + x-default in alternates.languages', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
    });
    expect(m.alternates?.languages?.['en-US']).toBe('https://codebase.design/pricing');
    expect(m.alternates?.languages?.['x-default']).toBe(
      'https://codebase.design/pricing'
    );
  });

  it('defaults robots to index, follow', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
    });
    expect(m.robots).toEqual({ index: true, follow: true });
  });

  it('emits noindex when robots is set to false', () => {
    const m = buildMetadata({
      title: 'Settings',
      description: 'x',
      pathname: '/settings',
      robots: false,
    });
    expect(m.robots).toMatchObject({ index: false, follow: false });
  });

  it('accepts a custom robots object', () => {
    const m = buildMetadata({
      title: 'Workspace',
      description: 'x',
      pathname: '/workspace',
      robots: { index: false, follow: true },
    });
    expect(m.robots).toEqual({ index: false, follow: true });
  });

  it('sets Open Graph URL, site name, and dynamic image', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
    });
    expect(m.openGraph?.url).toBe('https://codebase.design/pricing');
    expect(m.openGraph?.siteName).toBe('Codebase');
    // Next.js types openGraph.images as a union; we ship it as an array literal
    // so we can index the first entry directly.
    const images = m.openGraph?.images as Array<{ url: string }>;
    expect(images[0]?.url).toContain('/api/og?');
    expect(images[0]?.url).toContain('title=Pricing');
    expect(images[0]?.url).toContain('path=%2Fpricing');
  });

  it('uses a provided OG image override', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
      ogImage: '/pricing/opengraph-image',
    });
    const images = m.openGraph?.images as Array<{ url: string }>;
    expect(images[0]?.url).toBe('/pricing/opengraph-image');
  });

  it('uses dynamic OG images for detail routes', () => {
    const m = buildMetadata({
      title: 'CRM Dashboard Template',
      description: 'A template with auth, dashboard cards, and deploy-ready routing.',
      pathname: '/templates/crm-dashboard',
      category: 'template',
    });
    const images = m.openGraph?.images as Array<{ url: string }>;
    const twitter = m.twitter as { images: string[] };

    expect(images[0]?.url).toContain('/api/og?');
    expect(images[0]?.url).toContain('title=CRM+Dashboard+Template');
    expect(images[0]?.url).toContain('path=%2Ftemplates%2Fcrm-dashboard');
    expect(twitter.images[0]).toBe(images[0]?.url);
  });

  it('emits summary_large_image Twitter card by default', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
    });
    // Next's Twitter metadata type is a union; we set it as an object
    // literal above, so cast to read the card/creator fields.
    const twitter = m.twitter as { card: string; creator: string };
    expect(twitter.card).toBe('summary_large_image');
    expect(twitter.creator).toBe('@codeaboratory');
  });

  it('omits Twitter card when suppressTwitter is set', () => {
    const m = buildMetadata({
      title: 'Settings',
      description: 'x',
      pathname: '/settings',
      suppressTwitter: true,
    });
    expect(m.twitter).toBeUndefined();
  });

  it('merges category keywords with extra keywords', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
      keywords: ['free tier'],
    });
    expect(m.keywords).toContain('free tier');
    expect(m.keywords).toContain('AI app builder');
  });

  it('emits pinterest rich-pin meta', () => {
    const m = buildMetadata({
      title: 'Pricing',
      description: 'x',
      pathname: '/pricing',
    });
    expect(m.other?.['pinterest-rich-pin']).toBe('true');
  });
});
