import type { Metadata } from 'next';
import {
  KEYWORDS_BY_CATEGORY,
  OG_IMAGE_DEFAULT,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  SITE_LOCALE,
  SITE_NAME,
  SITE_SHORT_DESCRIPTION,
  SITE_TWITTER_HANDLE,
  type KeywordCategory,
} from './defaults';
import { alternateLocalesFor, canonicalFor } from './canonical';
import { buildDynamicOgImageUrl } from './ogImage';

export interface BuildMetadataInput {
  // Human-readable page title, minus the site suffix. The suffix is appended
  // unless `suppressSuffix` is true (used on the home page where the title
  // already is the brand name).
  title: string;
  description: string;
  pathname: string;
  category?: KeywordCategory;
  keywords?: string[];
  // Override the default OG image path. Accepts absolute path ('/x.png') or
  // fully qualified URL. Relative paths get resolved via Next's metadataBase.
  ogImage?: string;
  // Controls robots indexing. Defaults to index,follow on public routes.
  // `false` short-hand disables both index and follow.
  robots?: Metadata['robots'] | false;
  suppressSuffix?: boolean;
  // Opt-out of emitting twitter card tags (rare — private screens).
  suppressTwitter?: boolean;
}

// Builds a complete Metadata object. Any page not going through this helper
// will be missing canonical, hreflang, or richer OG/Twitter shapes; callers
// should never bypass it.
export function buildMetadata(input: BuildMetadataInput): Metadata {
  const {
    title,
    description,
    pathname,
    category = 'marketing',
    keywords: extraKeywords,
    ogImage,
    robots,
    suppressSuffix = false,
    suppressTwitter = false,
  } = input;

  const fullTitle = suppressSuffix ? title : `${title} — ${SITE_NAME}`;
  const canonical = canonicalFor(pathname);
  const languages = alternateLocalesFor(pathname);
  const resolvedOgImage = ogImage ?? buildDynamicOgImageUrl({
    title,
    description,
    pathname,
    category,
  }) ?? OG_IMAGE_DEFAULT;
  const keywords = [
    ...KEYWORDS_BY_CATEGORY[category],
    ...(extraKeywords ?? []),
  ];

  const resolvedRobots: Metadata['robots'] =
    robots === false
      ? { index: false, follow: false, nocache: true }
      : robots ?? { index: true, follow: true };

  const metadata: Metadata = {
    title: fullTitle,
    description,
    keywords,
    alternates: {
      canonical,
      languages,
    },
    robots: resolvedRobots,
    openGraph: {
      title: fullTitle,
      description,
      url: canonical,
      siteName: SITE_NAME,
      locale: SITE_LOCALE,
      type: 'website',
      images: [
        {
          url: resolvedOgImage,
          width: OG_IMAGE_WIDTH,
          height: OG_IMAGE_HEIGHT,
          alt: `${title} — ${SITE_NAME}`,
        },
      ],
    },
    other: {
      'pinterest-rich-pin': 'true',
    },
  };

  if (!suppressTwitter) {
    metadata.twitter = {
      card: 'summary_large_image',
      title: fullTitle,
      description: description.length > 200 ? SITE_SHORT_DESCRIPTION : description,
      images: [resolvedOgImage],
      creator: SITE_TWITTER_HANDLE,
      site: SITE_TWITTER_HANDLE,
    };
  }

  return metadata;
}
