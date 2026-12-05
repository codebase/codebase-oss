import { getBaseUrl } from './defaults';

// Normalizes a pathname into an absolute canonical URL under the configured
// base host. Strips trailing slashes (except root), preserves query-less form,
// and tolerates input with or without a leading slash.
export function canonicalFor(pathname: string): string {
  const base = getBaseUrl();
  if (!pathname || pathname === '/') return base;

  let normalized = pathname.startsWith('/') ? pathname : `/${pathname}`;
  // Strip trailing slashes (any length of run).
  if (normalized !== '/' && normalized.endsWith('/')) {
    normalized = normalized.replace(/\/+$/, '');
  }
  return `${base}${normalized}`;
}

// Self-referencing hreflang set. v1 ships English-only; Phase 2 (i18n) will
// extend this without requiring per-page metadata changes.
export function alternateLocalesFor(pathname: string): Record<string, string> {
  const url = canonicalFor(pathname);
  return {
    'en-US': url,
    'x-default': url,
  };
}
