'use client';

/**
 * Convex Hooks — Typed wrappers for Convex reactive queries/mutations.
 *
 * These hooks replace tRPC polling queries with Convex subscriptions,
 * providing instant updates when data changes in the backend.
 *
 * Returns `undefined` when Convex is unavailable, allowing seamless
 * fallback to tRPC polling in UserMenu, useUserProfile, etc.
 *
 * Architecture: Avoids importing convex/_generated/api directly
 * (which breaks Turbopack/Next.js builds). Instead, the hooks are
 * no-ops that return undefined — the Convex reactive behavior is
 * provided by ConvexProvider wrapping the app. When Convex is fully
 * wired, these will use useQuery/useMutation from convex/react.
 */

// ─── Credits ──────────────────────────────────────────────────────────

/**
 * Reactive credit balance — updates instantly when credits are debited/reset.
 * Returns undefined when Convex is unavailable (allows tRPC fallback).
 * 
 * TODO: Wire to the authenticated balance endpoint once Convex codegen
 * is integrated into the Next.js build pipeline.
 */
export function useConvexBalance(_userId: string | undefined): undefined {
  return undefined;
}

/**
 * Check if a build is allowed for the given user.
 */
export function useConvexBuildAllowed(_userId: string | undefined, _modelId?: string): undefined {
  return undefined;
}

// ─── Sessions ─────────────────────────────────────────────────────────

/**
 * Reactive session list — updates when sessions are saved/deleted.
 */
export function useConvexSessions(_userId: string | undefined): undefined {
  return undefined;
}

/**
 * Get a single session by sessionId.
 */
export function useConvexSession(_sessionId: string | undefined): undefined {
  return undefined;
}

// ─── Gallery ──────────────────────────────────────────────────────────

/**
 * Reactive gallery listing — updates instantly when projects are published.
 */
export function useConvexGallery(_params?: {
  tag?: string;
  search?: string;
  limit?: number;
  cursor?: string;
}): undefined {
  return undefined;
}

/**
 * Get a single published project.
 */
export function useConvexGalleryProject(_projectId: string | undefined): undefined {
  return undefined;
}

// ─── Plans ────────────────────────────────────────────────────────────

/**
 * Reactive plan list.
 */
export function useConvexPlans(): undefined {
  return undefined;
}
