import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Metadata } from 'next';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { LegalDocRenderer } from '@/components/legal/LegalDocRenderer';
import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList } from '@/lib/seo/jsonld';
import { buildMetadata } from '@/lib/seo/metadata';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('legalDocs.terms.metadata');
  return buildMetadata({
    title: t('title'),
    description: 'Terms governing the use of Codebase services operated by QuantumDesk LTD.',
    pathname: '/terms',
    category: 'marketing',
  });
}

function loadTerms(fallback: string): string {
  try {
    return readFileSync(
      join(process.cwd(), 'content', 'legal', 'terms-of-service.md'),
      'utf-8',
    );
  } catch {
    return fallback;
  }
}

export default async function TermsPage() {
  const t = await getTranslations('legalDocs.terms');
  const markdown = loadTerms(t('fallbackMarkdown'));
  return (
    <MarketingLayout>
      <JsonLd
        id="terms-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: t('title'), href: '/terms' },
        ])}
      />
      <LegalDocRenderer title={t('title')} markdown={markdown} />
    </MarketingLayout>
  );
}
