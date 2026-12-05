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
  const t = await getTranslations('legalDocs.dpa.metadata');
  return buildMetadata({
    title: t('title'),
    description: 'How organizations can request separate data-processing terms for Codebase.',
    pathname: '/dpa',
    category: 'marketing',
  });
}

function loadDpa(fallback: string): string {
  try {
    return readFileSync(
      join(process.cwd(), 'content', 'legal', 'dpa.md'),
      'utf-8',
    );
  } catch {
    return fallback;
  }
}

export default async function DpaPage() {
  const t = await getTranslations('legalDocs.dpa');
  const markdown = loadDpa(t('fallbackMarkdown'));
  return (
    <MarketingLayout>
      <JsonLd
        id="dpa-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: t('title'), href: '/dpa' },
        ])}
      />
      <LegalDocRenderer title={t('title')} markdown={markdown} />
    </MarketingLayout>
  );
}
