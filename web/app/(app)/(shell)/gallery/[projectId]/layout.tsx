import type { Metadata } from 'next';
import { buildMetadata } from '@/lib/seo/metadata';
import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList, creativeWork } from '@/lib/seo/jsonld';
import { getTranslations } from 'next-intl/server';
import { describeGalleryProject, fetchGalleryProjectMetadata } from '@/lib/gallery';

interface LayoutParams {
  params: Promise<{ projectId: string }>;
}

export async function generateMetadata({ params }: LayoutParams): Promise<Metadata> {
  const { projectId } = await params;
  const t = await getTranslations('gallery.detail.metadata');
  const project = await fetchGalleryProjectMetadata(projectId);
  const fallbackTitle = t('title', { id: projectId.slice(0, 8) });
  const fallbackDescription = t('description');

  return buildMetadata({
    title: project?.title || fallbackTitle,
    description: describeGalleryProject(project, fallbackDescription),
    pathname: `/gallery/${projectId}`,
    category: 'gallery',
  });
}

export default async function GalleryProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const t = await getTranslations('gallery.detail');
  const project = await fetchGalleryProjectMetadata(projectId);
  const pathname = `/gallery/${projectId}`;
  const fallbackName = t('structuredData.projectName', { id: projectId.slice(0, 8) });
  const projectName = project?.title || fallbackName;
  const description = describeGalleryProject(project, t('metadata.description'));

  return (
    <>
      <JsonLd
        id="gallery-project-schema"
        schemas={creativeWork({
          name: projectName,
          description,
          pathname,
          datePublished: project?.publishedAt ? new Date(project.publishedAt).toISOString() : undefined,
          author: project?.userId,
        })}
      />
      <JsonLd
        id="gallery-project-breadcrumbs"
        schemas={breadcrumbList([
          { name: t('breadcrumbs.home'), href: '/' },
          { name: t('breadcrumbs.gallery'), href: '/gallery' },
          { name: projectName, href: pathname },
        ])}
      />
      {children}
    </>
  );
}
