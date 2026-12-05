/**
 * Vanity-slug labels nobody may claim — the route's copy of
 * convex/reservedSlugs.ts (Convex enforces it again in claimSlug).
 * tests/reservedSlugs.test.ts fails if the two lists drift.
 */
export const RESERVED_SLUGS = Object.freeze([
  'www',
  'api',
  'app',
  'sites',
  'cdn',
  'mail',
  'admin',
  'assets',
  'static',
  'status',
  'docs',
  'preview',
]);

// The shape of a project id: a slug with it could shadow an automatic host.
const PROJECT_ID_LABEL = /^[0-9a-f]{8}$/;

export function isReservedSlug(slug) {
  const label = String(slug || '').trim().toLowerCase();
  return RESERVED_SLUGS.includes(label) || PROJECT_ID_LABEL.test(label);
}
