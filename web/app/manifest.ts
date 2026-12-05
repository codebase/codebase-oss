import type { MetadataRoute } from 'next';

export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Codebase — AI App Builder',
    short_name: 'Codebase',
    description: 'Build anything. Own everything. Watch the AI build your app, then own the source.',
    start_url: '/workspace',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#060010',
    theme_color: '#3b82f6',
    categories: ['developer-tools', 'productivity', 'utilities'],
    icons: [
      {
        src: '/favicon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
      // Square PNG icons are required for installability + the Web Push
      // notification icon. An installed PWA is also what unlocks Web Push on
      // iOS. The maskable 512 lets Android crop to its adaptive-icon shape.
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
