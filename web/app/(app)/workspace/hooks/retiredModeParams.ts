/**
 * Params from the retired Easy/Advanced split. Old links and bookmarks still
 * carry them; they select nothing now, so the route drops them from the URL.
 */
export const RETIRED_MODE_PARAMS = ['mode', 'easy-mode'] as const;

/** The query string without retired mode params, or null when there were none. */
export function withoutRetiredModeParams(searchParams: URLSearchParams): string | null {
  if (!RETIRED_MODE_PARAMS.some((key) => searchParams.has(key))) return null;
  const params = new URLSearchParams(searchParams.toString());
  for (const key of RETIRED_MODE_PARAMS) params.delete(key);
  const qs = params.toString();
  return qs ? `?${qs}` : '';
}
