/**
 * Per-project accent for the gallery grid.
 *
 * The catalog family (skills, frameworks, benchmark) gives every CatalogCard
 * an accent hairline drawn from what the card *is* — a skill's surface, a
 * framework's brand color. Gallery projects carry no such attribute, so the
 * accent is derived from the project id: stable across renders and sorts, and
 * spread across the palette so a grid of community builds reads as a set
 * rather than a wall of identical blue.
 */

/** Palette shared with the rest of the catalog surfaces. */
export const GALLERY_ACCENTS = [
  '#3b82f6', // blue
  '#8b5cf6', // violet
  '#06b6d4', // cyan
  '#22c55e', // green
  '#f59e0b', // amber
  '#ec4899', // pink
] as const;

export function accentForId(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return GALLERY_ACCENTS[hash % GALLERY_ACCENTS.length] ?? GALLERY_ACCENTS[0];
}
