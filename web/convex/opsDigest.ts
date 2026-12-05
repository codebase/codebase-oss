/**
 * Weekly ops digest — one bounded, read-only roll-up over a time window.
 *
 * The backend posts this to Discord every Monday (services/opsDigest.js) and
 * calls it twice, once for the week just ended and once for the week before,
 * so the embed can show the comparison. Every read goes through a time index
 * on the window, capped at MAX_ROWS so a runaway week degrades to a flagged
 * partial count instead of an unbounded scan.
 *
 * The aggregators are pure and exported so tests can drive them with fixture
 * rows without a Convex runtime.
 */
import { internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const MAX_ROWS = 20_000;
export const X402_PACK_ID = "x402";
export const X402_USER_PREFIX = "x402:";
const TOP_FAILURES = 3;
// Gallery unpublishes have no time index of their own; the most recently
// published rows that are now unpublished are the only bounded view of them.
const UNPUBLISH_SCAN_ROWS = 1_000;

export type TopupRow = { userId: string; packId: string; credits: number; grantedAt: number };
export type ReceiptRow = {
  at: number;
  trafficClass?: "organic" | "qa";
  terminalStatus?: string;
  buildExecutionMs?: number;
  buildOutcome?: string;
  capacityOverflow?: string;
};
export type DeploymentRow = {
  projectId: string;
  status: string;
  createdAt: number;
  rolledBackFrom?: string;
};
export type GalleryRow = { isPublished: boolean; unpublishedAt?: number };
export type ApiKeyRow = { userId: string; createdAt: number; oauthClientId?: string };

export type Window = { start: number; end: number };

const inWindow = (at: number | undefined, w: Window) =>
  typeof at === "number" && at >= w.start && at < w.end;

export function aggregatePayments(rows: TopupRow[]) {
  const payers = new Set<string>();
  let count = 0;
  let credits = 0;
  for (const row of rows) {
    if (row.packId !== X402_PACK_ID) continue;
    count += 1;
    credits += row.credits;
    payers.add(row.userId);
  }
  return { count, credits, distinctPayers: payers.size };
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[mid - 1] ?? 0) + upper) / 2;
}

export function aggregateBuilds(rows: ReceiptRow[]) {
  const durations: number[] = [];
  const failures = new Map<string, number>();
  let started = 0;
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  for (const row of rows) {
    if (row.trafficClass === "qa") continue;
    started += 1;
    if (row.terminalStatus === "completed") {
      completed += 1;
      if (typeof row.buildExecutionMs === "number") durations.push(row.buildExecutionMs);
    } else if (row.terminalStatus === "failed") {
      failed += 1;
      const code = row.buildOutcome ?? row.capacityOverflow ?? "unknown";
      failures.set(code, (failures.get(code) ?? 0) + 1);
    } else if (row.terminalStatus === "cancelled") {
      cancelled += 1;
    }
  }
  const topFailures = [...failures.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, TOP_FAILURES)
    .map(([code, count]) => ({ code, count }));
  return { started, completed, failed, cancelled, medianDurationMs: median(durations), topFailures };
}

export function aggregatePublishes(deployments: DeploymentRow[], gallery: GalleryRow[], window: Window) {
  const projects = new Set<string>();
  let ready = 0;
  let error = 0;
  let rollbacks = 0;
  for (const row of deployments) {
    projects.add(row.projectId);
    if (row.status === "ready") ready += 1;
    else if (row.status === "error") error += 1;
    if (row.rolledBackFrom) rollbacks += 1;
  }
  const unpublishes = gallery.filter((g) => !g.isPublished && inWindow(g.unpublishedAt, window)).length;
  return { count: deployments.length, ready, error, distinctProjects: projects.size, rollbacks, unpublishes };
}

export function aggregateAccounts(keys: ApiKeyRow[]) {
  const wallets = new Set<string>();
  let apiKeysCreated = 0;
  for (const row of keys) {
    if (row.oauthClientId) continue; // connector grants are not owner-created keys
    apiKeysCreated += 1;
    // The x402 gate mints exactly one key when it provisions a wallet account,
    // so a key under an x402 user in the window is a new wallet account.
    if (row.userId.startsWith(X402_USER_PREFIX)) wallets.add(row.userId);
  }
  return { apiKeysCreated, walletAccounts: wallets.size };
}

export const weekly = internalQuery({
  args: { start: v.number(), end: v.number() },
  handler: async (ctx, window) => {
    if (!(window.end > window.start)) throw new Error("ops digest window must end after it starts");
    const { start, end } = window;

    const topups = await ctx.db
      .query("creditTopups")
      .withIndex("by_grantedAt", (q) => q.gte("grantedAt", start).lt("grantedAt", end))
      .take(MAX_ROWS);
    const receipts = await ctx.db
      .query("routingReceipts")
      .withIndex("by_at", (q) => q.gte("at", start).lt("at", end))
      .take(MAX_ROWS);
    const deployments = await ctx.db
      .query("deployments")
      .withIndex("by_createdAt", (q) => q.gte("createdAt", start).lt("createdAt", end))
      .take(MAX_ROWS);
    const gallery = await ctx.db
      .query("publishedProjects")
      .withIndex("by_published", (q) => q.eq("isPublished", false))
      .order("desc")
      .take(UNPUBLISH_SCAN_ROWS);
    const keys = await ctx.db
      .query("apiKeys")
      .withIndex("by_createdAt", (q) => q.gte("createdAt", start).lt("createdAt", end))
      .take(MAX_ROWS);

    const truncated = [topups, receipts, deployments, keys].some((rows) => rows.length >= MAX_ROWS);
    return {
      window,
      truncated,
      payments: aggregatePayments(topups),
      builds: aggregateBuilds(receipts),
      publishes: aggregatePublishes(deployments, gallery, window),
      accounts: aggregateAccounts(keys),
    };
  },
});
