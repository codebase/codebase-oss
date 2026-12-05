import type { Metadata } from 'next';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { breadcrumbList } from '@/lib/seo/jsonld';
import { fetchModelUsage } from '@/lib/modelUsage';
import { ModelsPageClient } from './ModelsPageClient';

export const metadata: Metadata = buildMetadata({
  title: 'Models and credits per build',
  description:
    'Every model Codebase offers, what it is good for, its retail rate, and the credits a build actually costs, measured from successful builds. 1 credit = $0.001.',
  pathname: '/models',
  category: 'marketing',
  keywords: ['open models', 'credits per build', 'model pricing', 'ai app builder models'],
});

export default async function ModelsPage() {
  const payload = await fetchModelUsage();

  return (
    <MarketingLayout>
      <JsonLd
        id="models-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Models', href: '/models' },
        ])}
      />
      <ModelsPageClient payload={payload} />
    </MarketingLayout>
  );
}
