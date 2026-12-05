/**
 * Vanity-slug labels nobody may claim. Mirrored for the Express route in
 * backend/lib/reservedSlugs.js; backend/tests/reservedSlugs.test.ts fails if
 * the two lists drift.
 *
 * Platform labels would let a customer answer for our own services, and an
 * 8-hex label is the shape of a project id, so a slug could shadow another
 * project's automatic `<projectId>` host.
 */
export const RESERVED_SLUGS: readonly string[] = Object.freeze([
  "www",
  "api",
  "app",
  "sites",
  "cdn",
  "mail",
  "admin",
  "assets",
  "static",
  "status",
  "docs",
  "preview",
]);

const PROJECT_ID_LABEL = /^[0-9a-f]{8}$/;

export function isReservedSlug(slug: string): boolean {
  const label = String(slug || "").trim().toLowerCase();
  return RESERVED_SLUGS.includes(label) || PROJECT_ID_LABEL.test(label);
}
