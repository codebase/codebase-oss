import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { buildMetadata } from '@/lib/seo/metadata';
import { routeDescriptions } from '@/lib/seo/descriptions';

const d = routeDescriptions['/projects']!;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('projects.metadata');
  return buildMetadata({
    title: t('title'),
    description: t('description'),
    pathname: '/projects',
    category: d.category,
  });
}

export default function ProjectsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
