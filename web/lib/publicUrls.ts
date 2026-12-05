// Single source for every public contact point. Two places disagreeing on a
// GitHub org, Discord invite or mailbox means one of them is a dead end, so
// nothing outside this file should spell these out.
export const DOCS_URL = '/docs';
export const PUBLIC_SOURCE_URL = 'https://github.com/codebase/codebase-cli';
export const BUILD_LIMITS_URL = '/docs/builds';
export const DISCORD_URL = 'https://discord.gg/mXNTKmN7ay';
export const CONTACT_EMAIL = 'contact@codebase.design';

export function contactMailto(subject?: string): string {
  return subject
    ? `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`
    : `mailto:${CONTACT_EMAIL}`;
}
