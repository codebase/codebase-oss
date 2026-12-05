/**
 * Prompts service — single point of truth for the backend's prompt
 * read/write operations against Convex.
 *
 * The route layer speaks this service contract (function names and returned
 * shapes) rather than Convex directly. The "client_prompt_id" route parameter
 * is the Convex `_id` (Id<"prompts">).
 *
 * Returned prompt shape stays:
 *   { id, clientPromptId, ownerUserId, title, content, description,
 *     visibility, usageCount, editCount, isFavorited, createdAt, updatedAt,
 *     tags }
 *
 * so existing route handlers and the frontend keep working unchanged.
 */
import {
  convexMutation,
  convexQuery,
} from '../lib/convexClient.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('PromptsService');

const SCOPE_SYSTEM = 'system';
const SCOPE_PUBLIC = 'public';

function userScope(userId) {
  return `user::${userId}`;
}

// Lazy import of the generated Convex API. Same dance as the rest of
// the codebase — the api.js is generated at deploy time and may not
// exist when CI builds for the first time.
let _api = null;
let _internal = null;
async function getApi() {
  if (_api) return _api;
  try {
    const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
    _api = mod.api;
    _internal = mod.internal;
  } catch {
    _api = null;
    _internal = null;
  }
  return _api;
}

/**
 * Throws if Convex isn't reachable from this process. Routes wrap calls
 * in a 503 when this throws.
 */
async function requireApi() {
  const api = await getApi();
  if (!api?.prompts) {
    const err = new Error('prompts_convex_unavailable');
    err.code = 'PROMPTS_BACKEND_DISABLED';
    err.status = 503;
    throw err;
  }
  return api;
}

/**
 * Same guard for the `internal` namespace. listByUser / incrementUsage /
 * incrementEditCount / saveToLibrary are declared internal* in convex, so they
 * are absent from `api` and must be reached here.
 */
async function requireInternal() {
  await getApi();
  if (!_internal?.prompts) {
    const err = new Error('prompts_convex_unavailable');
    err.code = 'PROMPTS_BACKEND_DISABLED';
    err.status = 503;
    throw err;
  }
  return _internal;
}

// ─── Reads (live aggregates + listings) ──────────────────────────────────

/**
 * Stats for a scope. Today we compute fresh from a tag rollup over the
 * shared/system prompts; per-user stats are derived from listByUser.
 * Returns { totalPrompts, counts: [{tag, count}], computedAt, scope, live }.
 */
export async function getStats({ scope = SCOPE_SYSTEM } = {}) {
  const api = await requireApi();
  // Read the maintained sharedPromptStats row — the same one
  // recomputeSharedStats writes. It carries the real total + per-tag counts.
  const row = await convexQuery(api.prompts.listSharedStats, {});
  if (row) {
    return {
      totalPrompts: row.totalPrompts ?? 0,
      counts: row.counts ?? [],
      computedAt: row.computedAt ?? Date.now(),
      scope,
      live: true,
    };
  }
  // Cold start (action never ran): fall back to listSharedTags + estimate.
  const tags = await convexQuery(api.prompts.listSharedTags, {});
  return {
    totalPrompts: 0,
    counts: (tags || []).map((tag) => ({ tag, count: 0 })),
    computedAt: Date.now(),
    scope,
    live: false,
  };
}

/**
 * Page of system/public prompts. Cursor is the Convex pagination cursor
 * (an opaque string) — the route layer treats it as opaque too.
 */
export async function listSharedPrompts({ tag = null, query: searchQuery = null, cursor = null, limit = 50 } = {}) {
  const api = await requireApi();
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const normalizedTag = typeof tag === 'string' && tag.trim() ? tag.trim() : null;
  const normalizedQuery = typeof searchQuery === 'string' && searchQuery.trim() ? searchQuery.trim() : null;

  const paginationOpts = {
    numItems: safeLimit,
    cursor: cursor || null,
  };

  let result;
  if (normalizedQuery) {
    result = await convexQuery(api.prompts.searchShared, {
      query: normalizedQuery,
      ...(normalizedTag ? { tag: normalizedTag } : {}),
      paginationOpts,
    });
  } else if (normalizedTag) {
    // Indexed tag lookup via the promptTags side table — O(log n) range
    // scan instead of paginate-then-filter on the prompts table.
    result = await convexQuery(api.prompts.listSharedByTagPaginated, {
      tag: normalizedTag,
      paginationOpts,
    });
  } else {
    result = await convexQuery(api.prompts.listSharedPaginated, {
      paginationOpts,
    });
  }

  return {
    page: (result?.page ?? []).map(rowToPrompt),
    isDone: Boolean(result?.isDone),
    continueCursor: result?.continueCursor ?? null,
  };
}

/**
 * Small sample of shared prompts for the workspace suggestion chips.
 */
export async function listSharedSample({ count = 20 } = {}) {
  const api = await requireApi();
  const safeCount = Math.min(Math.max(Number(count) || 20, 1), 50);
  const sample = await convexQuery(api.prompts.listSharedSample, { count: safeCount });
  return (sample ?? []).map((row) => ({
    _id: String(row._id),
    title: row.title ?? '',
    content: row.content && row.content.length > 500
      ? String(row.content).slice(0, 500)
      : (row.content ?? ''),
  }));
}

/**
 * The user's library (private + their public prompts).
 */
export async function listUserPrompts({ userId, tag = null, limit = 100 } = {}) {
  const api = await requireApi();
  if (!userId) throw badInput('userId required');
  const safeLimit = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const rows = await convexQuery((await requireInternal()).prompts.listByUser, { userId, limit: safeLimit });
  let prompts = (rows ?? []).map(rowToPrompt);
  if (tag) {
    const t = String(tag).toLowerCase();
    prompts = prompts.filter((p) => p.tags.some((pt) => pt.toLowerCase() === t));
  }
  return prompts;
}

/**
 * Distinct tags either in a user's library or in the system catalog.
 */
export async function listTags({ scope }) {
  const api = await requireApi();
  if (scope === SCOPE_SYSTEM || scope === SCOPE_PUBLIC) {
    // Read from the maintained sharedPromptStats row so we get every tag
    // in the catalog, not a 500-prompt sample.
    const row = await convexQuery(api.prompts.listSharedStats, {});
    if (row?.counts?.length) {
      return row.counts.map((c) => c.tag).slice().sort();
    }
    // Cold start fallback (stats action never ran).
    const tags = await convexQuery(api.prompts.listSharedTags, {});
    return (tags ?? []).slice().sort();
  }
  // scope = `user::${userId}`. Derive per-user tags via listTags(userId).
  const match = typeof scope === 'string' ? scope.match(/^user::(.+)$/) : null;
  if (!match) {
    throw badInput(`unsupported scope: ${scope}`);
  }
  const tags = await convexQuery(api.prompts.listTags, { userId: match[1] });
  return (tags ?? []).slice().sort();
}

/**
 * Distinct tags in the caller's library. Convenience wrapper around
 * `listTags({ scope: userScope(userId) })`.
 */
export async function listUserTags({ userId }) {
  if (!userId) throw badInput('userId required');
  return listTags({ scope: userScope(userId) });
}

// ─── Writes (mirror the existing service surface) ────────────────────────

export async function createPrompt({ userId, title, content, description, tags, visibility }) {
  const id = await convexMutation((await requireInternal()).prompts.create, {
    userId,
    title,
    content,
    description: description ?? undefined,
    tags: tags ?? [],
    visibility: visibility === 'public' ? 'public' : 'private',
  });
  // Service contract: return `{ clientPromptId }`. We use the Convex
  // doc id as the stable external handle.
  return { clientPromptId: String(id) };
}

export async function updatePrompt({ clientPromptId, userId, title, content, description, tags, visibility }) {
  const internal = await requireInternal();
  const args = {
    id: clientPromptId,
    userId,
  };
  if (title !== undefined && title !== null) args.title = title;
  if (content !== undefined && content !== null) args.content = content;
  if (description !== undefined) args.description = description ?? undefined;
  if (Array.isArray(tags)) args.tags = tags;
  if (visibility === 'public' || visibility === 'private') args.visibility = visibility;
  await convexMutation(internal.prompts.update, args);
}

export async function deletePrompt({ clientPromptId, userId }) {
  const internal = await requireInternal();
  await convexMutation(internal.prompts.remove, { id: clientPromptId, userId });
}

export async function toggleFavorite({ clientPromptId, userId }) {
  const internal = await requireInternal();
  await convexMutation(internal.prompts.toggleFavorite, { id: clientPromptId, userId });
}

export async function incrementUsage({ clientPromptId, userId: _userId }) {
  const api = await requireApi();
  // incrementUsage on Convex doesn't take a userId today — the count is
  // global. The argument is kept so the route layer doesn't change shape.
  await convexMutation((await requireInternal()).prompts.incrementUsage, { id: clientPromptId });
}

export async function incrementEditCount({ clientPromptId, userId: _userId }) {
  const api = await requireApi();
  await convexMutation((await requireInternal()).prompts.incrementEditCount, { id: clientPromptId });
}

export async function saveToLibrary({ sourceClientPromptId, userId }) {
  const api = await requireApi();
  const id = await convexMutation((await requireInternal()).prompts.saveToLibrary, {
    sourcePromptId: sourceClientPromptId,
    userId,
  });
  return { derivedClientPromptId: String(id) };
}

// ─── Seed (still bridge-only via the internal mutation) ─────────────────

/**
 * Apply one batch of curated prompts via the internal seed mutation.
 * Day-to-day seeding goes through `scripts/seed-prompts.ts` directly.
 */
export async function seedSystemPrompts({ batchId: _batchId, prompts }) {
  const api = await requireApi();
  // `internal.prompts.seed` needs the admin-keyed client.
  const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
  if (!mod?.internal?.prompts?.seed) {
    const err = new Error('prompts.seed internal mutation unavailable');
    err.status = 500;
    throw err;
  }
  return await convexMutation(mod.internal.prompts.seed, { prompts });
}

// ─── Helpers ─────────────────────────────────────────────────────────────

function badInput(message) {
  const err = new Error(message);
  err.status = 400;
  err.code = 'BAD_INPUT';
  return err;
}

/**
 * Translate a Convex prompts row into the prompt shape the route layer
 * and the frontend expect. Convex's `_id` becomes both the numeric `id`
 * (kept for legacy compat — frontend code that reads `id` keeps working)
 * and the externalized `clientPromptId`.
 */
function rowToPrompt(row) {
  const id = String(row._id ?? '');
  return {
    id,
    clientPromptId: id,
    ownerUserId: row.userId ?? '',
    title: row.title ?? '',
    content: row.content ?? '',
    description: row.description ?? null,
    visibility: typeof row.visibility === 'string' ? row.visibility.toLowerCase() : 'public',
    usageCount: Number(row.usageCount ?? 0),
    editCount: Number(row.editCount ?? 0),
    isFavorited: Boolean(row.isFavorited),
    createdAt: Number(row.createdAt ?? row._creationTime ?? 0),
    updatedAt: Number(row.updatedAt ?? 0),
    tags: Array.isArray(row.tags) ? row.tags : [],
  };
}

// Re-exports used by health/admin routes.
export { SCOPE_SYSTEM, SCOPE_PUBLIC, userScope };
