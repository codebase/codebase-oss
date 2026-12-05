import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList } from '@/lib/seo/jsonld';

const d = routeDescriptions['/skills']!;

export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/skills',
  category: d.category,
  keywords: d.keywords,
});

export default function SkillsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd
        id="skills-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: d.title, href: '/skills' },
        ])}
      />
      {children}
    </>
  );
}
