/**
 * Q-50 — Convex ownership helpers.
 *
 * See `web/convex/OWNERSHIP_AUDIT.md` for the classification this helper
 * supports. Today the trust root is the backend process; these helpers
 * provide defense-in-depth so that even if a backend route mishandles
 * the caller identity the mutation will refuse to write another user's
 * document.
 */
import type { MutationCtx, QueryCtx } from "./_generated/server";

export class OwnershipError extends Error {
  readonly code = "ownership_violation";
  constructor(message: string) {
    super(message);
    this.name = "OwnershipError";
  }
}

export class UnauthenticatedError extends Error {
  readonly code = "unauthenticated";
  constructor(message = "Unauthenticated") {
    super(message);
    this.name = "UnauthenticatedError";
  }
}

/**
 * Require a Convex-authenticated identity. Reserved for future direct-client
 * flows — returns the identity or throws. Today the backend is the trusted
 * caller so most mutations skip this and rely on `assertOwnerByIndex`.
 */
export async function requireAuthenticatedUser(ctx: QueryCtx | MutationCtx) {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new UnauthenticatedError();
  return identity;
}

/**
 * The verified caller externalId, or null when the request carries no Convex
 * auth token (anonymous / public read). `subject` is set by the JWT bridge to
 * the user's externalId (see web/convex/auth.config.ts + /api/convex-token).
 */
export async function callerExternalId(
  ctx: QueryCtx | MutationCtx,
): Promise<string | null> {
  const identity = await ctx.auth.getUserIdentity();
  return identity?.subject ?? null;
}

/**
 * The verified caller externalId, throwing UnauthenticatedError when absent.
 * Use in every owner/admin-scoped function so identity comes from the token,
 * never from a client-supplied argument.
 */
export async function requireCallerExternalId(
  ctx: QueryCtx | MutationCtx,
): Promise<string> {
  const subject = await callerExternalId(ctx);
  if (!subject) throw new UnauthenticatedError();
  return subject;
}

/**
 * Resolve the effective caller during the auth migration: prefer the verified
 * token subject; fall back to a supplied argument only when no token is present
 * (e.g. trusted backend admin-key calls that have no user identity). Once every
 * client call carries a token, the fallback becomes dead and the arg is dropped.
 *
 * `requireMatch` (default true) rejects a token whose subject disagrees with a
 * supplied arg — a spoof attempt — so the arg can never override real identity.
 */
export async function resolveCaller(
  ctx: QueryCtx | MutationCtx,
  suppliedExternalId?: string | null,
  opts: { requireMatch?: boolean } = {},
): Promise<string> {
  const requireMatch = opts.requireMatch ?? true;
  const subject = await callerExternalId(ctx);
  if (subject) {
    if (requireMatch && suppliedExternalId && suppliedExternalId !== subject) {
      throw new OwnershipError(
        "caller identity does not match the supplied user id",
      );
    }
    return subject;
  }
  if (suppliedExternalId) return suppliedExternalId;
  throw new UnauthenticatedError();
}

/**
 * Resolve the caller's own `users` row from the verified token subject.
 * `subject` is the externalId; legacy rows key on email, so both are tried
 * (same lookup order as the recentChats guard).
 */
export async function requireCallerUser(ctx: QueryCtx | MutationCtx) {
  const externalId = await requireCallerExternalId(ctx);
  const user =
    (await ctx.db
      .query("users")
      .withIndex("by_externalId", (q) => q.eq("externalId", externalId))
      .unique()) ??
    (await ctx.db
      .query("users")
      .withIndex("by_email", (q) => q.eq("email", externalId))
      .unique());
  if (!user) throw new OwnershipError("caller not found");
  return user;
}

/**
 * Assert that a client-supplied user identifier denotes the caller, and return
 * the verified row. Accepts the Convex document id, the externalId, or the
 * email, because modules historically passed different forms of "userId"
 * (favorites passes an Id<"users">, rateLimits passes a bare string). Callers
 * stay free to keep the argument for indexing; it can no longer name a
 * stranger.
 */
export async function requireSelf(
  ctx: QueryCtx | MutationCtx,
  suppliedUserId: string,
) {
  const user = await requireCallerUser(ctx);
  if (
    suppliedUserId !== user._id &&
    suppliedUserId !== user.externalId &&
    suppliedUserId !== user.email
  ) {
    throw new OwnershipError(
      "caller identity does not match the supplied user id",
    );
  }
  return user;
}

/**
 * Thin functional variant, easy to unit-test without a full Convex env:
 * fetches a row via the supplied fetcher, asserts `row.userId === callerUserId`.
 * Used by wrappers in individual mutation files.
 */
export async function assertOwnership<
  Row extends { userId?: string } | null | undefined
>(params: {
  row: Row;
  callerUserId: string;
  kind: string;
}): Promise<NonNullable<Row>> {
  const { row, callerUserId, kind } = params;
  if (!row) {
    throw new OwnershipError(`${kind} not found`);
  }
  const rowUserId = (row as { userId?: string }).userId;
  if (!rowUserId) {
    throw new OwnershipError(`${kind} has no owner — refusing to mutate`);
  }
  if (rowUserId !== callerUserId) {
    throw new OwnershipError(
      `${kind} is owned by another user — refusing to mutate`
    );
  }
  return row as NonNullable<Row>;
}

/**
 * In-mutation convenience: fetch by a (table, index, key) tuple and assert
 * ownership. Returns the verified row for the caller to patch/delete.
 */
export async function assertOwnerByIndex<Name extends string>(
  ctx: MutationCtx | QueryCtx,
  opts: {
    table: Name;
    index: string;
    keyField: string;
    keyValue: string;
    callerUserId: string;
  }
) {
  const { table, index, keyField, keyValue, callerUserId } = opts;


  const row = await (ctx.db as any)
    .query(table)
    .withIndex(index, (q: any) => q.eq(keyField, keyValue))
    .unique();
  return assertOwnership({ row, callerUserId, kind: table });
}
