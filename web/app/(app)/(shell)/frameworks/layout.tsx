import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList } from '@/lib/seo/jsonld';

const d = routeDescriptions['/frameworks']!;

export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/frameworks',
  category: d.category,
  keywords: d.keywords,
});

export default function FrameworksLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd
        id="frameworks-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: d.title, href: '/frameworks' },
        ])}
      />
      {children}
    </>
  );
}
