'use client';

import { useSharedTagsList } from '@/lib/prompts/hooks';

export {
  CANONICAL_TAGS,
  CRYPTO_FAMILY_TAGS,
  EXISTING_FAMILY_TAGS,
  GAMING_FAMILY_TAGS,
  MARKETING_FAMILY_TAGS,
  MODEL_FAMILY_TAGS,
  WEB3_FAMILY_TAGS,
  SCAFFOLD_IDS,
  SCAFFOLD_LABELS,
  SCAFFOLD_TAG_LABELS,
  SCAFFOLD_TAGS,
  SOCIAL_FAMILY_TAGS,
  TAG_SYNONYMS,
  TRACKED_FLOOR_TAGS,
  canonicalizeTag,
  findScaffoldTag,
  withoutScaffoldTags,
} from './promptTagCatalog';
export type { ScaffoldId } from './promptTagCatalog';

/**
 * Single source of truth for the cross-feature tag taxonomy.
 * Used by /prompts, /gallery, and any future surface that filters by tag.
 *
 * Live counts are served by the Convex-backed REST API
 * (`/api/v1/prompts/shared/tags`). The static canonical list lives in
 * `./promptTagCatalog` and is re-exported above so Node-only scripts
 * (e.g. `web/scripts/check-category-floors.ts`) can consume it without
 * pulling in React or the prompts client.
 */
export function useSharedTags(): string[] {
  const tags = useSharedTagsList();
  return tags ?? [];
}
