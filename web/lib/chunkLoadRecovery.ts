export const CHUNK_RELOAD_STORAGE_KEY = 'codebase_last_chunk_reload_at';
export const CHUNK_RELOAD_SOURCE_STORAGE_KEY = 'codebase_last_chunk_reload_source';
export const CHUNK_RELOAD_COOLDOWN_MS = 10_000;
export const CHUNK_RELOAD_QUERY_KEY = '__codebase_reload';

const CHUNK_LOAD_ERROR_PATTERN = /ChunkLoadError|Loading chunk .* failed|Failed to fetch dynamically imported module|Importing a module script failed/i;
const CHUNK_LOAD_RESOURCE_PATTERN = /\/_next\/static\/chunks\//i;

function stringPart(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function isChunkLoadError(value: unknown): boolean {
  if (!value) return false;

  const record = value as {
    name?: unknown;
    message?: unknown;
    stack?: unknown;
    filename?: unknown;
    error?: unknown;
    reason?: unknown;
    target?: { src?: unknown };
  };

  if (record.error && record.error !== value && isChunkLoadError(record.error)) return true;
  if (record.reason && record.reason !== value && isChunkLoadError(record.reason)) return true;

  const message = [
    record.name,
    record.message,
  ].map(stringPart).filter(Boolean).join(' ');
  if (CHUNK_LOAD_ERROR_PATTERN.test(message)) return true;

  const resource = [record.filename, record.target?.src]
    .map(stringPart)
    .filter(Boolean)
    .join(' ');
  return CHUNK_LOAD_RESOURCE_PATTERN.test(resource);
}

export function buildStaleChunkReloadUrl(href: string, reloadId: number): string {
  const url = new URL(href);
  url.searchParams.set(CHUNK_RELOAD_QUERY_KEY, String(reloadId));
  return url.toString();
}

export function buildStaleChunkFallbackHref(
  buildSha = process.env.NEXT_PUBLIC_BUILD_SHA,
): string {
  const token = String(buildSha || 'manual').trim() || 'manual';
  return `?${CHUNK_RELOAD_QUERY_KEY}=${encodeURIComponent(token)}`;
}

export function reloadOnceForStaleChunk(options: {
  cooldownMs?: number;
  force?: boolean;
  source?: string;
} = {}): boolean {
  if (typeof window === 'undefined') return false;

  const now = Date.now();
  const cooldownMs = options.cooldownMs ?? CHUNK_RELOAD_COOLDOWN_MS;

  try {
    const previousRaw = window.sessionStorage.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const previous = Number(previousRaw || '0');
    if (!options.force && previousRaw && Number.isFinite(previous) && now - previous < cooldownMs) {
      return false;
    }

    window.sessionStorage.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
    if (options.source) {
      window.sessionStorage.setItem(CHUNK_RELOAD_SOURCE_STORAGE_KEY, options.source);
    }
  } catch {
    // Storage may be unavailable in private or restricted contexts; still try to recover.
  }

  // A plain reload may reuse the stale App Router document that referenced
  // the missing chunk. A unique query value forces a fresh document request;
  // replace keeps recovery attempts out of browser history.
  window.location.replace(buildStaleChunkReloadUrl(window.location.href, now));
  return true;
}
