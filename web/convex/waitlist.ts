import { internalMutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { v } from "convex/values";

type Status = "pending" | "confirmed" | "invited";
type Counts = { total: number; pending: number; confirmed: number; invited: number };

function tally(rows: Array<{ status: string }>): Counts {
  const counts: Counts = { total: rows.length, pending: 0, confirmed: 0, invited: 0 };
  for (const r of rows) {
    if (r.status === "pending" || r.status === "confirmed" || r.status === "invited") counts[r.status] += 1;
  }
  return counts;
}

async function counterRow(ctx: QueryCtx) {
  return await ctx.db
    .query("waitlistCounts")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .unique();
}

/**
 * Apply a status change to the counter row. The first write after the
 * counter existed seeds it from one full scan of the rows already there.
 */
export async function bumpWaitlistCounts(
  ctx: MutationCtx,
  change: { added?: Status; from?: Status; to?: Status },
) {
  const row = await counterRow(ctx);
  const counts: Counts = row
    ? { total: row.total, pending: row.pending, confirmed: row.confirmed, invited: row.invited }
    : tally(await ctx.db.query("waitlist").collect());
  // Seeding from the scan already includes the row being added/changed.
  if (row) {
    if (change.added) {
      counts.total += 1;
      counts[change.added] += 1;
    }
    if (change.from && change.to && change.from !== change.to) {
      counts[change.from] = Math.max(0, counts[change.from] - 1);
      counts[change.to] += 1;
    }
    await ctx.db.patch(row._id, { ...counts, updatedAt: Date.now() });
  } else {
    await ctx.db.insert("waitlistCounts", { key: "main", ...counts, updatedAt: Date.now() });
  }
}

// Pre-launch waitlist capture. internalMutation: writes come only from the
// backend's rate-limited POST /waitlist route (a public mutation let anyone
// holding the Convex URL fill the table unthrottled). Email is normalized
// and deduped here so every caller gets the same semantics.
export const join = internalMutation({
  args: {
    email: v.string(),
    source: v.optional(v.string()),
    referrer: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const email = args.email.trim().toLowerCase();
    const existing = await ctx.db
      .query("waitlist")
      .withIndex("by_email", (q) => q.eq("email", email))
      .unique();
    if (existing) {
      return { id: existing._id, created: false };
    }
    const id = await ctx.db.insert("waitlist", {
      email,
      source: args.source,
      referrer: args.referrer,
      status: "pending",
      createdAt: Date.now(),
    });
    await bumpWaitlistCounts(ctx, { added: "pending" });
    return { id, created: true };
  },
});

// Gate metric for gtm-011: the foundation gate passes at >=75 qualified
// entries. Count only — never expose addresses through a public surface.
// Reads one counter row; before the first write seeds it, falls back to a
// scan.
export const count = query({
  args: {},
  handler: async (ctx) => {
    const row = await counterRow(ctx);
    if (row) {
      return { total: row.total, pending: row.pending, confirmed: row.confirmed, invited: row.invited };
    }
    return tally(await ctx.db.query("waitlist").collect());
  },
});
