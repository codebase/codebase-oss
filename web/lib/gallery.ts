import { getBackendHttpBase } from './backend';
import { galleryPreviewUrl } from './previewOrigin';

export interface GalleryProjectMetadata {
  projectId: string;
  title: string;
  description?: string;
  originalPrompt?: string;
  tags?: string[];
  model?: string;
  provider?: string;
  userId?: string;
  publishedAt?: number;
  viewCount?: number;
  forkCount?: number;
  publisherVerified?: boolean;
}

function normalizeProject(raw: unknown): GalleryProjectMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const project = raw as Record<string, unknown>;
  if (typeof project.projectId !== 'string' || typeof project.title !== 'string') {
    return null;
  }

  return {
    projectId: project.projectId,
    title: project.title,
    description: typeof project.description === 'string' ? project.description : undefined,
    originalPrompt: typeof project.originalPrompt === 'string' ? project.originalPrompt : undefined,
    tags: Array.isArray(project.tags) ? project.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    model: typeof project.model === 'string' ? project.model : undefined,
    provider: typeof project.provider === 'string' ? project.provider : undefined,
    userId: typeof project.userId === 'string' ? project.userId : undefined,
    publishedAt: typeof project.publishedAt === 'number' ? project.publishedAt : undefined,
    viewCount: typeof project.viewCount === 'number' ? project.viewCount : undefined,
    forkCount: typeof project.forkCount === 'number' ? project.forkCount : undefined,
    publisherVerified: project.publisherVerified === true,
  };
}

export function describeGalleryProject(
  project: Pick<GalleryProjectMetadata, 'description' | 'originalPrompt'> | null | undefined,
  fallback: string,
): string {
  const description = project?.description?.trim() || project?.originalPrompt?.trim();
  if (!description) return fallback;
  return description.length > 200 ? `${description.slice(0, 197)}...` : description;
}

// With NEXT_PUBLIC_PREVIEW_DOMAIN set this is the snapshot's own origin;
// otherwise the same-origin /api/gallery-preview/ path (dev).
export function getGalleryPreviewUrl(projectId: string, backendBase = getBackendHttpBase()): string {
  return galleryPreviewUrl(projectId, `${backendBase}/api`);
}

export async function fetchGalleryProjectMetadata(projectId: string): Promise<GalleryProjectMetadata | null> {
  const backendBase = getBackendHttpBase();

  try {
    const response = await fetch(
      `${backendBase}/api/gallery-meta/${encodeURIComponent(projectId)}`,
      { cache: 'no-store' },
    );
    if (!response.ok) return null;

    const data = await response.json().catch(() => null);
    return normalizeProject(data?.project);
  } catch {
    return null;
  }
}
