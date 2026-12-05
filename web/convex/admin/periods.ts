/**
 * Shared period helpers for admin lifecycle/cashflow queries.
 * No Convex functions live here — pure utilities only, so the codegen
 * doesn't pick the file up as an api surface.
 */
import { v } from "convex/values";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

export type Period = "day" | "week" | "month" | "year";

export const PERIOD_VALIDATOR = v.union(
  v.literal("day"),
  v.literal("week"),
  v.literal("month"),
  v.literal("year"),
);

export function periodMs(p: Period): number {
  if (p === "day") return DAY_MS;
  if (p === "week") return WEEK_MS;
  if (p === "month") return 30 * DAY_MS;
  return 365 * DAY_MS;
}

export function defaultBuckets(p: Period): number {
  if (p === "day") return 14;
  if (p === "week") return 12;
  if (p === "month") return 12;
  return 5;
}

export function startOfBucket(ts: number, p: Period): number {
  if (p === "day") return Math.floor(ts / DAY_MS) * DAY_MS;
  if (p === "week") return Math.floor(ts / WEEK_MS) * WEEK_MS;
  if (p === "month") {
    const d = new Date(ts);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  }
  const d = new Date(ts);
  return Date.UTC(d.getUTCFullYear(), 0, 1);
}

export function shiftBucketStart(ts: number, p: Period, offset: number): number {
  const start = startOfBucket(ts, p);
  if (p === "day") return start + offset * DAY_MS;
  if (p === "week") return start + offset * WEEK_MS;
  const d = new Date(start);
  if (p === "month") {
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1);
  }
  return Date.UTC(d.getUTCFullYear() + offset, 0, 1);
}

export function bucketKey(ts: number, p: Period): string {
  const d = new Date(ts);
  if (p === "day") return d.toISOString().slice(0, 10);
  if (p === "week") {
    const start = startOfBucket(ts, "week");
    return new Date(start).toISOString().slice(0, 10);
  }
  if (p === "month") return d.toISOString().slice(0, 7);
  return String(d.getUTCFullYear());
}
