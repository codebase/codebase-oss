/**
 * Referral Service — bridges Express routes to Convex referral mutations.
 * Follows the same lazy-load pattern as creditService.js.
 */
import { convexQuery, convexMutation } from '../lib/convexClient.js';

let _api = null;
let _internal = null;
async function getApi() {
  if (!_api) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _api = mod.api;
      _internal = mod.internal;
    } catch {
      // Convex codegen not yet run — mutations will no-op
    }
  }
  return _api;
}
async function getInternal() {
  if (!_internal) await getApi();
  return _internal;
}

// Resolves an external identity string (session userId / email / OAuth sub)
// to the internal Convex `users` document. Returns null if the user isn't
// yet provisioned in Convex. Callers should treat null as a miss and either
// short-circuit (reads) or throw (writes).
async function resolveUserId(externalId) {
  const internal = await getInternal();
  if (!internal) return null;
  const user = await convexQuery(internal.users.getByExternalIdInternal, { externalId });
  return user?._id ?? null;
}

export async function getMyStats(externalId) {
  const api = await getApi();
  if (!api) return null;
  const userId = await resolveUserId(externalId);
  if (!userId) return null;
  return await convexQuery((await getInternal()).referrals.getMyStats, { userId });
}

export async function getMyEvents(externalId, limit) {
  const api = await getApi();
  if (!api) return [];
  const userId = await resolveUserId(externalId);
  if (!userId) return [];
  return await convexQuery((await getInternal()).referrals.getMyEvents, { userId, limit });
}

export async function getMyRewards(externalId) {
  const api = await getApi();
  if (!api) return [];
  const userId = await resolveUserId(externalId);
  if (!userId) return [];
  return await convexQuery((await getInternal()).referrals.getMyRewards, { userId });
}

export async function getMyGraph(externalId) {
  const api = await getApi();
  if (!api) return { nodes: [], edges: [], truncated: false };
  const userId = await resolveUserId(externalId);
  if (!userId) return { nodes: [], edges: [], truncated: false };
  return await convexQuery((await getInternal()).referrals.getMyGraph, { userId });
}

export async function generateCode(externalId, customCode, { isAdminIssued = false } = {}) {
  const api = await getApi();
  if (!api) throw new Error('Referral system unavailable');
  // Auto-provision the user if they don't exist yet so the referral
  // flow doesn't dead-end for new accounts that haven't built yet.
  let userId = await resolveUserId(externalId);
  if (!userId) {
    userId = await convexMutation((await getInternal()).users.getOrCreate, { externalId });
  }
  if (!userId) throw new Error('User not provisioned');
  const internal = await getInternal();
  return await convexMutation(internal.referrals.generateCode, { userId, customCode, isAdminIssued });
}

export async function validateCode(code) {
  const api = await getApi();
  if (!api) return { valid: false, reason: 'unavailable' };
  return await convexQuery(api.referrals.validateCode, { code });
}

export async function trackClick(code, anonId) {
  const api = await getApi();
  if (!api) return { tracked: false };
  return await convexMutation((await getInternal()).referrals.trackClick, { code, anonId });
}

export async function getPublicConfig() {
  const api = await getApi();
  if (!api) return null;
  return await convexQuery(api.referrals.getPublicConfig, {});
}
