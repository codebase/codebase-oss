import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList } from '@/lib/seo/jsonld';
import { getTranslations } from 'next-intl/server';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('gallery.metadata');
  return buildMetadata({
    title: t('title'),
    description: t('description'),
    pathname: '/gallery',
    category: 'gallery',
  });
}

export default async function GalleryLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('gallery.metadata.breadcrumbs');

  return (
    <>
      <JsonLd
        id="gallery-breadcrumbs"
        schemas={breadcrumbList([
          { name: t('home'), href: '/' },
          { name: t('gallery'), href: '/gallery' },
        ])}
      />
      {children}
    </>
  );
}
