import { SITE_NAME, SITE_DESCRIPTION, OG_IMAGE_DEFAULT } from './defaults';
import { canonicalFor } from './canonical';
import { PUBLIC_SOURCE_URL } from '@/lib/publicUrls';

// Every factory returns a schema.org-compatible plain object. Consumers
// stringify these inside a <script type="application/ld+json"> tag — see
// components/seo/JsonLd.tsx. Never emit raw HTML; JSON.stringify is the only
// safe encoding.

export type Schema = Record<string, unknown>;

const SCHEMA_CONTEXT = 'https://schema.org';

// Organization identity — emitted once from the root layout. Every page
// inherits via the website JSON-LD referring to it by @id.
export function organization(): Schema {
  const url = canonicalFor('/');
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'Organization',
    '@id': `${url}#organization`,
    name: 'Codebase Design',
    legalName: 'Codebase Design',
    url,
    logo: `${url}${OG_IMAGE_DEFAULT}`,
    sameAs: [
      PUBLIC_SOURCE_URL,
      'https://x.com/codeaboratory',
    ],
  };
}

// WebSite — enables Google's sitelinks searchbox when the target is wired
// (we point at /gallery for now; it's the most search-like surface).
export function website(): Schema {
  const url = canonicalFor('/');
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'WebSite',
    '@id': `${url}#website`,
    url,
    name: SITE_NAME,
    description: SITE_DESCRIPTION,
    publisher: { '@id': `${url}#organization` },
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${url}/gallery?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

// WebApplication / SoftwareApplication — marks the product.
export function webApplication(opts?: { priceUsd?: string }): Schema {
  const url = canonicalFor('/');
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'WebApplication',
    '@id': `${url}#webapp`,
    name: SITE_NAME,
    url,
    description: SITE_DESCRIPTION,
    applicationCategory: 'DeveloperApplication',
    operatingSystem: 'Web',
    browserRequirements: 'Requires JavaScript. Modern browsers.',
    offers: {
      '@type': 'Offer',
      price: opts?.priceUsd ?? '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
    },
    creator: { '@id': `${url}#organization` },
  };
}

export interface SoftwareApplicationInput {
  name: string;
  description: string;
  pathname: string;            // landing fragment, e.g. '/downloads#extension'
  downloadUrl: string;         // absolute URL to the artifact
  applicationCategory: string; // 'BrowserApplication', 'DesktopEnhancement', 'MobileApplication', 'DeveloperApplication'
  operatingSystem: string;     // 'Chrome OS, Edge', 'macOS, Windows, Linux', 'iOS', 'Android', 'Web'
  softwareVersion?: string;
  priceUsd?: string;
}

// SoftwareApplication — emitted per native client on the /downloads page so
// Google can render an "install" pill in the SERP. We model browser
// extensions as BrowserApplication, native desktops as DesktopEnhancement,
// and so on. The umbrella distribution spec drives the per-card emission
// list as new artifacts ship.
export function softwareApplication(input: SoftwareApplicationInput): Schema {
  const url = canonicalFor(input.pathname);
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'SoftwareApplication',
    name: input.name,
    description: input.description,
    url,
    downloadUrl: input.downloadUrl,
    applicationCategory: input.applicationCategory,
    operatingSystem: input.operatingSystem,
    ...(input.softwareVersion ? { softwareVersion: input.softwareVersion } : {}),
    offers: {
      '@type': 'Offer',
      price: input.priceUsd ?? '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
    },
    publisher: { '@id': `${canonicalFor('/')}#organization` },
  };
}

export interface BreadcrumbItem {
  name: string;
  href: string;
}

// BreadcrumbList — dynamic pages emit this so Google renders a breadcrumb
// trail in rich results.
export function breadcrumbList(trail: BreadcrumbItem[]): Schema {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'BreadcrumbList',
    itemListElement: trail.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: canonicalFor(item.href),
    })),
  };
}

export interface FaqEntry {
  question: string;
  answer: string;
}

export function faqPage(faqs: FaqEntry[]): Schema {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'FAQPage',
    mainEntity: faqs.map((f) => ({
      '@type': 'Question',
      name: f.question,
      acceptedAnswer: { '@type': 'Answer', text: f.answer },
    })),
  };
}

export interface ArticleInput {
  title: string;
  description: string;
  pathname: string;
  datePublished: string; // ISO 8601
  dateModified?: string;
  author?: string;
  image?: string;
}

export function article(input: ArticleInput): Schema {
  const url = canonicalFor(input.pathname);
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'Article',
    mainEntityOfPage: url,
    headline: input.title,
    description: input.description,
    image: input.image ? [canonicalFor(input.image)] : [canonicalFor(OG_IMAGE_DEFAULT)],
    datePublished: input.datePublished,
    dateModified: input.dateModified ?? input.datePublished,
    author: {
      '@type': 'Organization',
      name: input.author ?? 'Codebase Design',
      url: canonicalFor('/'),
    },
    publisher: { '@id': `${canonicalFor('/')}#organization` },
  };
}

export interface CreativeWorkInput {
  name: string;
  description: string;
  pathname: string;
  image?: string;
  datePublished?: string;
  author?: string;
}

export function creativeWork(input: CreativeWorkInput): Schema {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'CreativeWork',
    name: input.name,
    description: input.description,
    url: canonicalFor(input.pathname),
    image: input.image ? canonicalFor(input.image) : canonicalFor(OG_IMAGE_DEFAULT),
    ...(input.datePublished ? { datePublished: input.datePublished } : {}),
    author: {
      '@type': input.author ? 'Person' : 'Organization',
      name: input.author ?? 'Codebase Design',
    },
  };
}

export interface ProductTemplateInput {
  name: string;
  description: string;
  pathname: string;
  image?: string;
}

// Templates modelled as Product with a zero-price Offer. The catalog has
// no real SKUs so we don't emit `sku`, `gtin`, etc. — just enough for
// Google's template rich results.
export function productTemplate(input: ProductTemplateInput): Schema {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'Product',
    name: input.name,
    description: input.description,
    image: input.image ? canonicalFor(input.image) : canonicalFor(OG_IMAGE_DEFAULT),
    url: canonicalFor(input.pathname),
    brand: { '@type': 'Brand', name: 'Codebase' },
    offers: {
      '@type': 'Offer',
      url: canonicalFor(input.pathname),
      price: '0',
      priceCurrency: 'USD',
      availability: 'https://schema.org/InStock',
    },
  };
}

export interface ItemListInput {
  name: string;
  pathname: string;
  items: Array<{ name: string; href: string }>;
}

export function itemList(input: ItemListInput): Schema {
  return {
    '@context': SCHEMA_CONTEXT,
    '@type': 'ItemList',
    name: input.name,
    url: canonicalFor(input.pathname),
    numberOfItems: input.items.length,
    itemListElement: input.items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      url: canonicalFor(item.href),
    })),
  };
}
