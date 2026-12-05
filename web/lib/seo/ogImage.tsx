import { ImageResponse } from 'next/og';
import {
  OG_IMAGE_DEFAULT,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  SITE_NAME,
  SITE_SHORT_DESCRIPTION,
} from './defaults';

export interface DynamicOgImageInput {
  title: string;
  description: string;
  pathname: string;
  category?: string;
}

export function buildDynamicOgImageUrl(input: DynamicOgImageInput): string {
  const title = input.title.trim();
  const description = input.description.trim();
  const pathname = input.pathname.trim() || '/';
  if (!title || !description) return OG_IMAGE_DEFAULT;

  const params = new URLSearchParams({
    title,
    description,
    path: pathname,
  });
  if (input.category) params.set('category', input.category);
  return `/api/og?${params.toString()}`;
}

export function renderOpenGraphImage(input: DynamicOgImageInput): ImageResponse {
  const title = input.title.trim() || SITE_NAME;
  const description = input.description.trim() || SITE_SHORT_DESCRIPTION;
  const pathname = input.pathname.trim() || '/';
  const category = input.category?.trim() || 'launch';

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          padding: 72,
          color: '#f8fafc',
          background:
            'linear-gradient(135deg, #020617 0%, #111827 45%, #1d4ed8 100%)',
          fontFamily: 'Inter, Arial, sans-serif',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <div
              style={{
                width: 44,
                height: 44,
                borderRadius: 12,
                background: '#f8fafc',
                color: '#0f172a',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontSize: 28,
                fontWeight: 900,
              }}
            >
              C
            </div>
            <div style={{ fontSize: 30, fontWeight: 800 }}>{SITE_NAME}</div>
          </div>
          <div
            style={{
              padding: '10px 18px',
              borderRadius: 999,
              background: 'rgba(255,255,255,0.14)',
              border: '1px solid rgba(255,255,255,0.18)',
              fontSize: 18,
              textTransform: 'uppercase',
              letterSpacing: 1.2,
            }}
          >
            {category}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 26 }}>
          <div
            style={{
              fontSize: title.length > 56 ? 58 : 70,
              lineHeight: 1.02,
              fontWeight: 900,
              letterSpacing: -1,
              maxWidth: 940,
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: 30,
              lineHeight: 1.32,
              color: 'rgba(248,250,252,0.82)',
              maxWidth: 860,
            }}
          >
            {description.length > 150 ? `${description.slice(0, 147)}...` : description}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            color: 'rgba(248,250,252,0.70)',
            fontSize: 22,
          }}
        >
          <div>codebase.design</div>
          <div>{pathname}</div>
        </div>
      </div>
    ),
    {
      width: OG_IMAGE_WIDTH,
      height: OG_IMAGE_HEIGHT,
    },
  );
}
