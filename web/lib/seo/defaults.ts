// Site-wide SEO constants.
//
// Exists so every `buildMetadata` call, JSON-LD factory, robots.ts, sitemap.ts,
// and OG image route draws from a single source of truth. Changing the
// canonical host or the brand name happens here once, not in 30 files.

export const SITE_NAME = 'Codebase';
export const SITE_DESCRIPTION =
  'Build anything. Own everything. Describe an app, watch the AI build it live, then download the source. Open-source CLI. No training on your code.';
export const SITE_SHORT_DESCRIPTION =
  'Build anything. Own everything. Watch the AI build your app, then own the source.';

// Fallback if NEXT_PUBLIC_BASE_URL is unset. Production value. Never append
// a trailing slash — `canonicalFor` joins paths with a leading `/` and
// depending on trailing-slash assumptions here would double up.
export const SITE_BASE_URL_FALLBACK = 'https://codebase.design';

export const SITE_LOCALE = 'en_US';
export const SITE_TWITTER_HANDLE = '@codeaboratory';

export const OG_IMAGE_DEFAULT = '/og-image.png';
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

// Resolves the configured base URL at call-time (not module-load time) so
// tests can mutate `process.env.NEXT_PUBLIC_BASE_URL` per-case.
export function getBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_BASE_URL;
  if (!raw || raw.startsWith('encrypted:') || raw.includes('://encrypted:')) {
    return SITE_BASE_URL_FALLBACK;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return SITE_BASE_URL_FALLBACK;
    }
    return parsed.origin.replace(/\/+$/, '');
  } catch {
    return SITE_BASE_URL_FALLBACK;
  }
}

// `true` on the public production deployment. Vercel variables are retained
// for compatibility, but self-hosted builds do not set them. The canonical
// production hostname keeps a production-mode local build from accidentally
// making a preview deployment indexable.
export function isProductionEnvironment(): boolean {
  const env = process.env.NEXT_PUBLIC_CODEBASE_ENV
    ?? process.env.NEXT_PUBLIC_VERCEL_ENV
    ?? process.env.VERCEL_ENV;
  if (env) return env === 'production';
  return process.env.NODE_ENV === 'production'
    && getBaseUrl() === SITE_BASE_URL_FALLBACK;
}

// Category keywords bundled by route type. Individual route descriptions
// may append to this list; they should not replace it.
export const KEYWORDS_BY_CATEGORY = {
  marketing: [
    'AI app builder',
    'open-source AI',
    'open-weight models',
    'no-code',
    'web3',
    'codebase',
  ],
  template: ['AI template', 'starter app', 'open-source template', 'codebase'],
  gallery: ['AI gallery', 'showcase', 'community apps', 'codebase'],
  prompts: ['AI prompts', 'system prompts', 'prompt library', 'codebase'],
  product: ['AI workspace', 'app builder', 'codebase'],
  legal: ['codebase', 'privacy', 'terms'],
  private: ['codebase'],
} as const;

export type KeywordCategory = keyof typeof KEYWORDS_BY_CATEGORY;
