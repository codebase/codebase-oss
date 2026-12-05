import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { MarketingLayout } from '@/components/layout/MarketingLayout';
import { StaticDocShell } from '@/components/layout/StaticDocShell';
import { JsonLd } from '@/components/seo/JsonLd';
import { getMDXComponents } from '@/components/docs/mdx-components';
import { buildMetadata } from '@/lib/seo/metadata';
import { breadcrumbList } from '@/lib/seo/jsonld';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { source } from '@/lib/docs/source';

interface DocsPageProps {
  params: Promise<{ slug?: string[] }>;
}

export function generateStaticParams() {
  return source.generateParams('slug');
}

export async function generateMetadata({ params }: DocsPageProps): Promise<Metadata> {
  const { slug } = await params;
  const page = source.getPage(slug);

  if (!page) {
    return {};
  }

  const fallback = routeDescriptions['/docs'];

  return buildMetadata({
    title: page.data.title ?? fallback?.title ?? 'Codebase Docs',
    description: page.data.description ?? fallback?.description ?? 'Developer guides for Codebase.',
    pathname: page.url,
    category: 'marketing',
    keywords: ['developer docs', 'API docs', 'Codebase docs'],
  });
}

export default async function DocsPage({ params }: DocsPageProps) {
  const { slug } = await params;
  const page = source.getPage(slug);

  if (!page) {
    notFound();
  }

  const MdxContent = page.data.body;

  return (
    <MarketingLayout>
      <JsonLd
        id="docs-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Docs', href: '/docs' },
          ...(page.url === '/docs' ? [] : [{ name: page.data.title ?? 'Guide', href: page.url }]),
        ])}
      />
      <StaticDocShell
        eyebrow="Docs"
        title={page.data.title ?? 'Codebase Docs'}
        subtitle={page.data.description}
        size="lg"
      >
        <MdxContent components={getMDXComponents()} />
      </StaticDocShell>
    </MarketingLayout>
  );
}
