import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList, itemList } from '@/lib/seo/jsonld';
import { getTranslations } from 'next-intl/server';
import { TEMPLATES } from './templateData';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('templates.metadata');
  return buildMetadata({
    title: t('title'),
    description: t('description'),
    pathname: '/templates',
    category: 'template',
    keywords: ['starter templates', 'boilerplate', 'web app templates'],
  });
}

export default async function TemplatesLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('templates.metadata');
  const catalogItems = TEMPLATES.filter((template) => template.featured)
    .slice(0, 12)
    .map((template) => ({
      name: template.title,
      href: `/templates/${template.slug}`,
    }));

  return (
    <>
      <JsonLd
        id="templates-breadcrumbs"
        schemas={breadcrumbList([
          { name: 'Home', href: '/' },
          { name: t('title'), href: '/templates' },
        ])}
      />
      <JsonLd
        id="templates-item-list"
        schemas={itemList({
          name: t('title'),
          pathname: '/templates',
          items: catalogItems,
        })}
      />
      {children}
    </>
  );
}
