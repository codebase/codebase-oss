'use client';

import { useCallback } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';

/**
 * Query-string-backed view state for the operator pages.
 *
 * `AdminUsers` and `BuildSuccessDashboard` already put their state in the URL
 * (see AdminUsers.tsx:69-83); the surfaces added in
 * feature-admin-remaining-pages.md kept theirs in `useState`, so "look at the
 * stuck webhooks" could not be sent to anyone as a link and a refresh dropped
 * the operator back to the default tab. This is that same pattern, factored
 * once so eight pages do not each re-derive it.
 *
 * `router.replace` rather than `push`: flipping a filter is not a navigation
 * step, and filling the back stack with filter changes makes Back useless for
 * actually leaving the page.
 */
export function useAdminViewState() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const get = useCallback(
    (key: string, fallback: string): string => searchParams?.get(key) ?? fallback,
    [searchParams],
  );

  const set = useCallback(
    (key: string, value: string | null, opts?: { defaultValue?: string }) => {
      const params = new URLSearchParams(searchParams?.toString() ?? '');
      // Keep the default out of the URL so a shared link carries only what the
      // operator actually changed.
      if (!value || value === opts?.defaultValue) params.delete(key);
      else params.set(key, value);
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [router, pathname, searchParams],
  );

  return { get, set };
}

/**
 * Coerce a raw query-string value to one of the allowed options.
 *
 * A URL is user input: someone can hand-edit `?tab=` to anything, and a
 * controlled `<Tabs>` given an unknown value renders no panel at all. Falling
 * back is what keeps a mistyped link showing a page instead of a blank.
 */
export function resolveParam<T extends string>(
  raw: string | null | undefined,
  fallback: T,
  allowed: readonly T[],
): T {
  if (raw === null || raw === undefined) return fallback;
  return (allowed as readonly string[]).includes(raw) ? (raw as T) : fallback;
}

/** One tab/filter value: reads from the URL, writes back on change. */
export function useAdminParam<T extends string>(
  key: string,
  fallback: T,
  allowed: readonly T[],
): [T, (next: T) => void] {
  const { get, set } = useAdminViewState();
  const value = resolveParam(get(key, fallback), fallback, allowed);
  return [value, (next: T) => set(key, next, { defaultValue: fallback })];
}

/**
 * A boolean toggle. Only the non-default state appears in the URL, so a
 * shared link reads as the deviation from normal ("…&revoked=1") rather than
 * carrying every switch on the page.
 */
export function useAdminFlag(
  key: string,
  fallback = false,
): [boolean, (next: boolean) => void] {
  const { get, set } = useAdminViewState();
  const raw = get(key, fallback ? '1' : '0');
  const value = raw === '1' ? true : raw === '0' ? false : fallback;
  return [
    value,
    (next: boolean) => set(key, next ? '1' : '0', { defaultValue: fallback ? '1' : '0' }),
  ];
}

/**
 * Free text — a search term. Unvalidated by design: any string is a legitimate
 * query, and the server bounds what it will scan.
 */
export function useAdminText(key: string): [string, (next: string) => void] {
  const { get, set } = useAdminViewState();
  return [get(key, ''), (next: string) => set(key, next, { defaultValue: '' })];
}
