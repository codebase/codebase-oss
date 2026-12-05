import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList, faqPage } from '@/lib/seo/jsonld';
import { getTranslations } from 'next-intl/server';

const d = routeDescriptions['/pricing']!;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('pricing.metadata');
  return buildMetadata({
    title: t('title'),
    description: t('description'),
    pathname: '/pricing',
    category: d.category,
    keywords: d.keywords,
  });
}

// Representative FAQ entries. These match the visible copy in the
// pricing page for this segment; keep the two in sync when the FAQ block changes.
const PRICING_FAQ = [
  {
    question: 'Do credits expire?',
    answer: 'Credits never expire on paid tiers. They roll over month-to-month until used.',
  },
  {
    question: 'Can I cancel any time?',
    answer: 'Yes. Cancel from /settings at any time. No penalties, no fine print.',
  },
  {
    question: 'What does "open-weight" mean?',
    answer:
      'Open-weight means the AI model weights themselves are public, so the platform can be self-hosted and audited. It is stronger than "open API" access and weaker than a fully reproducible training pipeline.',
  },
  {
    question: 'Is my code private?',
    answer: 'Yes. Codebase does not train on your code and does not share projects across accounts.',
  },
];

export default async function PricingLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('pricing.metadata');
  return (
    <>
      <JsonLd id="pricing-faq" schemas={faqPage(PRICING_FAQ)} />
      <JsonLd
        id="pricing-breadcrumbs"
        schemas={breadcrumbList([
          { name: t('breadcrumbs.home'), href: '/' },
          { name: t('breadcrumbs.pricing'), href: '/pricing' },
        ])}
      />
      {children}
    </>
  );
}
