import { env } from '../lib/env.js';

/**
 * The stable hostname a Codebase-hosted project publishes to:
 * `<projectId>.<PUBLISHED_SITES_DOMAIN>` (codebase.guru by default). The
 * deploy provider, the production build env and the Farcaster manifest all
 * derive it from here so the domain in the manifest and the signed
 * association can never disagree with where the site is served.
 */
export function publishedSiteHostname(projectId, environment = env) {
  const zoneDomain = String(environment.PUBLISHED_SITES_DOMAIN || 'codebase.guru').toLowerCase();
  return `${String(projectId).toLowerCase()}.${zoneDomain}`;
}

export function publishedSiteUrl(projectId, environment = env) {
  return `https://${publishedSiteHostname(projectId, environment)}`;
}
