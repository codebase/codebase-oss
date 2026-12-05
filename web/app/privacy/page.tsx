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
  const t = await getTranslations('legalDocs.privacy.metadata');
  return buildMetadata({
    title: t('title'),
    description: 'How QuantumDesk LTD collects, uses, discloses, and protects information in Codebase.',
    pathname: '/privacy',
    category: 'marketing',
  });
}

function loadPrivacyPolicy(fallback: string): string {
  try {
    return readFileSync(
      join(process.cwd(), 'content', 'legal', 'privacy-policy.md'),
      'utf-8',
    );
  } catch {
    return fallback;
  }
}

export default async function PrivacyPage() {
  const t = await getTranslations('legalDocs.privacy');
  const markdown = loadPrivacyPolicy(t('fallbackMarkdown'));
  return (
    <MarketingLayout>
      <JsonLd
        id="privacy-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: t('title'), href: '/privacy' },
        ])}
      />
      <LegalDocRenderer title={t('title')} markdown={markdown} />
    </MarketingLayout>
  );
}
