// Docs links resolve to the Codebase Swagger UI hosted at
// https://codebase.design/api-docs/. Swagger UI uses its own anchor format
// (#/<TagName>/<operationId>); only the Chat tag is wired in the OpenAPI
// spec today, so the other entries land on the docs index until more tags
// land.

export type DocsLink = { slug: string; label: string; url: string };

const BASE = 'https://codebase.design/api-docs/';

export const DOCS_LINKS: DocsLink[] = [
  { slug: 'chat', label: 'Chat API', url: `${BASE}#/Chat` },
  { slug: 'api-keys', label: 'API keys', url: BASE },
  { slug: 'rate-limits', label: 'Rate limits', url: BASE },
  { slug: 'authentication', label: 'Authentication', url: BASE },
];

export function docsUrl(slug: string): string {
  const link = DOCS_LINKS.find((l) => l.slug === slug);
  return link?.url ?? BASE;
}
