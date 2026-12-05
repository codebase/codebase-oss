import { GalleryDetailClient } from '@/components/gallery/GalleryDetailClient';
import { fetchGalleryProjectMetadata } from '@/lib/gallery';

interface PageProps {
  params: Promise<{ projectId: string }>;
}

export default async function GalleryDetailPage({ params }: PageProps) {
  const { projectId } = await params;
  const initialProject = await fetchGalleryProjectMetadata(projectId);

  return (
    <>
      <GalleryDetailClient projectId={projectId} initialProject={initialProject} />
    </>
  );
}
