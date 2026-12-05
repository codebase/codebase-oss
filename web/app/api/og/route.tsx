import { NextResponse } from 'next/server';
import { getBaseUrl, OG_IMAGE_DEFAULT } from '@/lib/seo/defaults';
import { renderOpenGraphImage } from '@/lib/seo/ogImage';

export const runtime = 'edge';

export function GET(request: Request): Response {
  const { searchParams } = new URL(request.url);
  const title = searchParams.get('title')?.trim();
  const description = searchParams.get('description')?.trim();

  if (!title || !description) {
    // Ingress may not preserve the original Host header. Always send link
    // crawlers to the configured public origin instead of an internal address.
    return NextResponse.redirect(new URL(OG_IMAGE_DEFAULT, getBaseUrl()), 302);
  }

  return renderOpenGraphImage({
    title,
    description,
    pathname: searchParams.get('path') || '/',
    category: searchParams.get('category') || 'marketing',
  });
}
