import type { MetadataRoute } from 'next';
import { getBaseUrl, isProductionEnvironment } from '@/lib/seo/defaults';

export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  const base = getBaseUrl();
  const publicRoutes = [
    '/',
    '/ai-app-builder',
    '/ai-website-builder',
    '/changelog',
    '/docs',
    '/waitlist',
    '/downloads',
    '/frameworks',
    '/gallery',
    '/pricing',
    '/privacy',
    '/skills',
    '/templates',
    '/terms',
    '/referrals',
    '/dpa',
    '/security',
  ];

  // Non-production: every environment (preview, development) must refuse
  // indexing, even if someone guesses the hostname. Belt-and-braces with
  // the X-Robots-Tag header middleware adds on the same request.
  if (!isProductionEnvironment()) {
    return {
      rules: [{ userAgent: '*', disallow: '/' }],
      sitemap: [`${base}/sitemap.xml`],
      host: base,
    };
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: publicRoutes,
        disallow: [
          '/workspace/',
          '/api/',
          '/settings/',
          '/admin/',
          '/login',
          '/logout',
          '/sign-in',
          '/_next/',
          '/monitoring',
          '/preview/',
        ],
      },
      {
        // Allow legitimate LLM crawlers on marketing surfaces — we want
        // citations. Everything private is already blocked above.
        userAgent: ['GPTBot', 'ChatGPT-User', 'Claude-Web', 'anthropic-ai', 'PerplexityBot', 'CCBot'],
        allow: publicRoutes,
        disallow: ['/workspace/', '/api/', '/settings/', '/admin/'],
      },
      {
        // Known training-data hoovers that ignore Crawl-Delay — hard block.
        userAgent: ['Bytespider', 'PetalBot'],
        disallow: ['/'],
      },
    ],
    sitemap: [`${base}/sitemap.xml`],
    host: base,
  };
}
