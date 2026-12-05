'use client';

/**
 * React hooks over the backend prompts REST surface.
 *
 * Goal: mirror the *shapes* the old direct Convex page expected
 * (`usePaginatedQuery` envelope, `useQuery` undefined-while-loading) while
 * allowing the backend to choose the public-content Convex deployment.
 * The hooks are not reactive — they refetch when inputs change and when the
 * supplied `refreshKey` increments. Mutations bump a shared key so writes show
 * up immediately.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { getBackendHttpBase } from '@/lib/backend';

// ─── Shared types ────────────────────────────────────────────────────────

export type PromptRow = {
  _id: string;
  clientPromptId: string;
  ownerUserId: string;
  title: string;
  content: string;
  description: string | null;
  visibility: 'private' | 'public';
  usageCount: number;
  editCount: number;
  isFavorited: boolean;
  createdAt: number;
  updatedAt: number;
  tags: string[];
};

export type SharedSampleRow = {
  _id: string;
  title: string;
  content: string;
};

export type StatsPayload = {
  totalPrompts: number;
  counts: Array<{ tag: string; count: number }>;
  computedAt: number;
  scope: string;
  live?: boolean;
};

function base() {
  return getBackendHttpBase();
}

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${base()}${path}`, { credentials: 'include' });
  if (!res.ok) {
    throw new Error(`prompts request failed: ${res.status} ${path}`);
  }
  return (await res.json()) as T;
}

function normalizeRow(raw: Record<string, unknown>): PromptRow {
  const cid = String(raw.clientPromptId ?? raw.client_prompt_id ?? '');
  return {
    _id: cid,
    clientPromptId: cid,
    ownerUserId: String(raw.ownerUserId ?? raw.owner_user_id ?? ''),
    title: String(raw.title ?? ''),
    content: String(raw.content ?? ''),
    description: (raw.description as string | null) ?? null,
    visibility: (raw.visibility as 'private' | 'public') === 'public' ? 'public' : 'private',
    usageCount: Number(raw.usageCount ?? raw.usage_count ?? 0),
    editCount: Number(raw.editCount ?? raw.edit_count ?? 0),
    isFavorited: Boolean(raw.isFavorited ?? raw.is_favorited ?? false),
    createdAt: Number(raw.createdAt ?? raw.created_at ?? 0),
    updatedAt: Number(raw.updatedAt ?? raw.updated_at ?? 0),
    tags: Array.isArray(raw.tags) ? (raw.tags as string[]) : [],
  };
}

// ─── Refresh key (writes invalidate reads) ───────────────────────────────

let refreshTick = 0;
const subscribers = new Set<() => void>();

function bumpRefresh() {
  refreshTick += 1;
  for (const cb of subscribers) cb();
}

function useRefreshKey() {
  const [tick, setTick] = useState(refreshTick);
  useEffect(() => {
    const cb = () => setTick(refreshTick);
    subscribers.add(cb);
    return () => {
      subscribers.delete(cb);
    };
  }, []);
  return tick;
}

// ─── Live shared stats ───────────────────────────────────────────────────

export function useSharedStats(scope: 'system' | 'public' = 'system') {
  const [data, setData] = useState<StatsPayload | null>(null);
  const tick = useRefreshKey();
  useEffect(() => {
    let alive = true;
    getJson<StatsPayload>(`/v1/prompts/shared/stats?scope=${scope}`)
      .then((s) => {
        if (alive) setData(s);
      })
      .catch(() => {
        if (alive) setData(null);
      });
    return () => {
      alive = false;
    };
  }, [scope, tick]);
  return data;
}

// ─── Shared catalog: distinct tags ───────────────────────────────────────

export function useSharedTagsList(): string[] | undefined {
  const [tags, setTags] = useState<string[] | undefined>(undefined);
  const tick = useRefreshKey();
  useEffect(() => {
    let alive = true;
    getJson<{ tags: string[] }>(`/v1/prompts/shared/tags`)
      .then((r) => {
        if (alive) setTags(r.tags ?? []);
      })
      .catch(() => {
        if (alive) setTags([]);
      });
    return () => {
      alive = false;
    };
  }, [tick]);
  return tags;
}

// ─── Shared catalog: small sample ────────────────────────────────────────

export function useSharedSample(count = 20): SharedSampleRow[] | undefined {
  const [rows, setRows] = useState<SharedSampleRow[] | undefined>(undefined);
  const tick = useRefreshKey();
  useEffect(() => {
    let alive = true;
    getJson<{ prompts: SharedSampleRow[] }>(`/v1/prompts/shared/sample?count=${count}`)
      .then((r) => {
        if (alive) setRows(r.prompts ?? []);
      })
      .catch(() => {
        if (alive) setRows([]);
      });
    return () => {
      alive = false;
    };
  }, [count, tick]);
  return rows;
}

// ─── Shared catalog: paginated list ──────────────────────────────────────

type PaginatedReturn = {
  prompts: PromptRow[];
  isLoadingFirstPage: boolean;
  isLoadingMore: boolean;
  canLoadMore: boolean;
  isDone: boolean;
  /** First-page fetch failed — the catalog is unavailable, not empty. */
  error: boolean;
  loadMore: () => void;
  retry: () => void;
};

const PAGE_SIZE = 50;

export function useSharedPromptsPaginated(opts?: {
  query?: string;
  tag?: string | null;
}): PaginatedReturn {
  const queryStr = (opts?.query ?? '').trim();
  const tag = opts?.tag ?? null;

  const [pages, setPages] = useState<PromptRow[][]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [isDone, setIsDone] = useState(false);
  const [isLoadingFirstPage, setLoadingFirst] = useState(true);
  const [isLoadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const tick = useRefreshKey();

  // Reset on filter change.
  useEffect(() => {
    setPages([]);
    setCursor(null);
    setIsDone(false);
    setLoadingFirst(true);
    setLoadingMore(false);
    setError(false);
  }, [queryStr, tag, tick, retryTick]);

  const fetchPage = useCallback(
    async (cursorArg: string | null) => {
      const params = new URLSearchParams();
      if (tag) params.set('tag', tag);
      if (queryStr) params.set('query', queryStr);
      if (cursorArg) params.set('cursor', cursorArg);
      params.set('limit', String(PAGE_SIZE));
      return getJson<{
        page: Array<Record<string, unknown>>;
        isDone: boolean;
        continueCursor: string | null;
      }>(`/v1/prompts/shared?${params.toString()}`);
    },
    [tag, queryStr],
  );

  // First page.
  useEffect(() => {
    let alive = true;
    fetchPage(null)
      .then((r) => {
        if (!alive) return;
        setPages([r.page.map(normalizeRow)]);
        setCursor(r.continueCursor);
        setIsDone(r.isDone);
        setLoadingFirst(false);
      })
      .catch(() => {
        if (!alive) return;
        // Surface the failure — an empty page here would render as
        // "no prompts yet" and hide a broken backend (GL-SITE-24).
        setPages([[]]);
        setIsDone(true);
        setLoadingFirst(false);
        setError(true);
      });
    return () => {
      alive = false;
    };
  }, [fetchPage, retryTick]);

  const loadMore = useCallback(() => {
    if (isDone || isLoadingMore || isLoadingFirstPage || !cursor) return;
    setLoadingMore(true);
    fetchPage(cursor)
      .then((r) => {
        setPages((prev) => [...prev, r.page.map(normalizeRow)]);
        setCursor(r.continueCursor);
        setIsDone(r.isDone);
        setLoadingMore(false);
      })
      .catch(() => {
        setIsDone(true);
        setLoadingMore(false);
      });
  }, [cursor, fetchPage, isDone, isLoadingFirstPage, isLoadingMore]);

  const flat = useMemo(() => pages.flat(), [pages]);

  const retry = useCallback(() => setRetryTick((n) => n + 1), []);

  return {
    prompts: flat,
    isLoadingFirstPage,
    isLoadingMore,
    canLoadMore: !isDone && !isLoadingFirstPage && !isLoadingMore,
    isDone,
    error,
    loadMore,
    retry,
  };
}

// ─── Shared catalog: simple list (non-paginated) ────────────────────────

/**
 * One-shot read of up to `limit` shared prompts. Compat shim for callers
 * that previously used the Convex `listShared` query (which returned the
 * first 200 system prompts). Backed by `/v1/prompts/shared`.
 */
export function useSharedPromptsList(
  limit = 200,
  opts?: { query?: string | null; tag?: string | null; enabled?: boolean },
): PromptRow[] | undefined {
  const [rows, setRows] = useState<PromptRow[] | undefined>(undefined);
  const tick = useRefreshKey();
  const safeLimit = Math.min(Math.max(limit, 1), 200);
  const queryStr = (opts?.query ?? '').trim();
  const tag = opts?.tag ?? null;
  const enabled = opts?.enabled ?? true;
  useEffect(() => {
    if (!enabled) {
      setRows(undefined);
      return;
    }
    let alive = true;
    setRows(undefined);
    const params = new URLSearchParams({ limit: String(safeLimit) });
    if (queryStr) params.set('query', queryStr);
    if (tag) params.set('tag', tag);
    getJson<{ page: Array<Record<string, unknown>> }>(`/v1/prompts/shared?${params.toString()}`)
      .then((r) => {
        if (alive) setRows(r.page.map(normalizeRow));
      })
      .catch(() => {
        if (alive) setRows([]);
      });
    return () => {
      alive = false;
    };
  }, [safeLimit, queryStr, tag, enabled, tick]);
  return rows;
}

// ─── User library ───────────────────────────────────────────────────────

export function useUserPrompts(userId: string, opts?: { tag?: string | null; limit?: number }) {
  const [data, setData] = useState<PromptRow[] | undefined>(undefined);
  const tick = useRefreshKey();
  const tag = opts?.tag ?? null;
  const limit = opts?.limit ?? 100;
  useEffect(() => {
    let alive = true;
    if (!userId) {
      setData([]);
      return;
    }
    const params = new URLSearchParams();
    if (tag) params.set('tag', tag);
    params.set('limit', String(limit));
    getJson<{ prompts: Array<Record<string, unknown>> }>(`/v1/prompts/me?${params.toString()}`)
      .then((r) => {
        if (alive) setData(r.prompts.map(normalizeRow));
      })
      .catch(() => {
        if (alive) setData([]);
      });
    return () => {
      alive = false;
    };
  }, [userId, tag, limit, tick]);
  return data;
}

export function useUserTags(userId: string): string[] | undefined {
  const [tags, setTags] = useState<string[] | undefined>(undefined);
  const tick = useRefreshKey();
  useEffect(() => {
    let alive = true;
    if (!userId) {
      setTags([]);
      return;
    }
    const params = new URLSearchParams();
    getJson<{ tags: string[] }>(`/v1/prompts/me/tags?${params.toString()}`)
      .then((r) => {
        if (alive) setTags(r.tags ?? []);
      })
      .catch(() => {
        if (alive) setTags([]);
      });
    return () => {
      alive = false;
    };
  }, [userId, tick]);
  return tags;
}

// ─── Mutations ──────────────────────────────────────────────────────────

async function postJson<T>(path: string, body: unknown, method = 'POST'): Promise<T> {
  const res = await fetch(`${base()}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`prompts ${method} ${path} failed: ${res.status} ${text.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

async function deleteJson<T>(path: string): Promise<T> {
  const res = await fetch(`${base()}${path}`, { method: 'DELETE', credentials: 'include' });
  if (!res.ok) {
    throw new Error(`prompts DELETE ${path} failed: ${res.status}`);
  }
  return (await res.json()) as T;
}

export type CreatePromptInput = {
  userId: string;
  title: string;
  content: string;
  description?: string;
  tags: string[];
  visibility: 'private' | 'public';
};

export async function createPrompt(input: CreatePromptInput): Promise<{ clientPromptId: string }> {
  const { userId: _userId, ...body } = input;
  const r = await postJson<{ clientPromptId: string }>(`/v1/prompts`, body);
  bumpRefresh();
  return r;
}

export type UpdatePromptInput = {
  id: string; // clientPromptId
  userId: string;
  title?: string;
  content?: string;
  description?: string;
  tags?: string[];
  visibility?: 'private' | 'public';
};

export async function updatePrompt(input: UpdatePromptInput) {
  const { id, userId: _userId, ...rest } = input;
  await postJson(`/v1/prompts/${encodeURIComponent(id)}`, rest, 'PATCH');
  bumpRefresh();
}

export async function removePrompt(input: { id: string; userId: string }) {
  await deleteJson(`/v1/prompts/${encodeURIComponent(input.id)}`);
  bumpRefresh();
}

export async function toggleFavorite(input: { id: string; userId: string }) {
  await postJson(`/v1/prompts/${encodeURIComponent(input.id)}/favorite`, {});
  bumpRefresh();
}

export async function incrementUsage(input: { id: string; userId: string }) {
  await postJson(`/v1/prompts/${encodeURIComponent(input.id)}/usage`, {});
  bumpRefresh();
}

export async function incrementEditCount(input: { id: string; userId: string }) {
  await postJson(`/v1/prompts/${encodeURIComponent(input.id)}/edit-count`, {});
  bumpRefresh();
}

export async function saveToLibrary(input: { sourceId: string; userId: string }) {
  const r = await postJson<{ derivedClientPromptId: string }>(
    `/v1/prompts/${encodeURIComponent(input.sourceId)}/save`,
    {},
  );
  bumpRefresh();
  return r;
}
