import type { Metadata } from 'next';
import { JsonLd } from '@/components/seo/JsonLd';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';
import { breadcrumbList } from '@/lib/seo/jsonld';

const d = routeDescriptions['/referrals']!;
export const metadata: Metadata = buildMetadata({
  title: d.title,
  description: d.description,
  pathname: '/referrals',
  category: d.category,
});

export default function ReferralsLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <JsonLd
        id="referrals-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: 'Referrals', href: '/referrals' },
        ])}
      />
      {children}
    </>
  );
}
