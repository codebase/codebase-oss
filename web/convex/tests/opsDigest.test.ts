import { describe, it, expect } from "vitest";
import { convexTest } from "convex-test";
import schema from "../schema";
import { internal } from "../_generated/api";
import { modules } from "./test.setup";
import {
  aggregateAccounts,
  aggregateBuilds,
  aggregatePayments,
  aggregatePublishes,
  median,
} from "../opsDigest";

const DAY = 24 * 60 * 60 * 1000;
const WEEK = 7 * DAY;
// Monday 2026-11-02 00:00 UTC; the digest week is [END - 7d, END).
const END = Date.UTC(2026, 10, 2);
const START = END - WEEK;
const current = { start: START, end: END };
const previous = { start: START - WEEK, end: START };

function harness() {
  return convexTest({ schema, modules } as any);
}

async function seedTopup(t: any, at: number, over: Record<string, unknown> = {}) {
  await t.run((ctx: any) =>
    ctx.db.insert("creditTopups", {
      userId: "x402:0xabc",
      sessionId: `x402:eip155:8453:${at}:${Math.random()}`,
      packId: "x402",
      credits: 200,
      grantedAt: at,
      ...over,
    }),
  );
}

async function seedReceipt(t: any, at: number, over: Record<string, unknown> = {}) {
  await t.run((ctx: any) =>
    ctx.db.insert("routingReceipts", {
      receiptKey: `s:${at}:${Math.random()}`,
      sessionId: "s",
      buildNumber: 1,
      at,
      recordVersion: 4,
      recordStage: 2,
      updatedAt: at,
      routerMode: "deterministic",
      canaryEnrolled: false,
      routerApplied: false,
      semanticStatus: "skipped",
      providerFallback: false,
      terminalStatus: "completed",
      buildExecutionMs: 60_000,
      ...over,
    }),
  );
}

async function seedDeployment(t: any, at: number, over: Record<string, unknown> = {}) {
  await t.run((ctx: any) =>
    ctx.db.insert("deployments", {
      projectId: "p1",
      userId: "u1",
      provider: "codebase",
      status: "ready",
      deployId: `d-${at}-${Math.random()}`,
      createdAt: at,
      ...over,
    }),
  );
}

async function seedGallery(t: any, over: Record<string, unknown> = {}) {
  await t.run((ctx: any) =>
    ctx.db.insert("publishedProjects", {
      projectId: `g-${Math.random()}`,
      userId: "u1",
      title: "t",
      description: "d",
      originalPrompt: "p",
      tags: [],
      sourceProjectDir: "/src",
      snapshotDir: "/snap",
      isPublished: true,
      publishedAt: START,
      viewCount: 0,
      forkCount: 0,
      ...over,
    }),
  );
}

async function seedKey(t: any, at: number, over: Record<string, unknown> = {}) {
  await t.run((ctx: any) =>
    ctx.db.insert("apiKeys", {
      userId: "ext-1",
      keyHash: `h-${at}-${Math.random()}`,
      prefix: "cb_live_x",
      name: "k",
      scopes: ["builds:write"],
      environment: "live",
      createdAt: at,
      ...over,
    }),
  );
}

describe("opsDigest aggregators", () => {
  it("counts only x402 top-ups and de-duplicates payer wallets", () => {
    const rows = [
      { userId: "x402:0xa", packId: "x402", credits: 200, grantedAt: START },
      { userId: "x402:0xa", packId: "x402", credits: 200, grantedAt: START },
      { userId: "x402:0xb", packId: "x402", credits: 200, grantedAt: START },
      { userId: "ext-1", packId: "pack_10k", credits: 10_000, grantedAt: START },
    ];
    expect(aggregatePayments(rows)).toEqual({ count: 3, credits: 600, distinctPayers: 2 });
  });

  it("medians completed durations and ranks failure codes, skipping QA traffic", () => {
    const rows = [
      { at: START, terminalStatus: "completed", buildExecutionMs: 10 },
      { at: START, terminalStatus: "completed", buildExecutionMs: 30 },
      { at: START, terminalStatus: "completed", buildExecutionMs: 20 },
      { at: START, terminalStatus: "failed", buildOutcome: "qa_failed" },
      { at: START, terminalStatus: "failed", buildOutcome: "qa_failed" },
      { at: START, terminalStatus: "failed", buildOutcome: "rolled_back" },
      { at: START, terminalStatus: "failed", capacityOverflow: "provider_saturated" },
      { at: START, terminalStatus: "failed" },
      { at: START, terminalStatus: "cancelled" },
      { at: START }, // still running or crashed: started, nothing else
      { at: START, trafficClass: "qa" as const, terminalStatus: "failed", buildOutcome: "failed" },
    ];
    expect(aggregateBuilds(rows)).toEqual({
      started: 10,
      completed: 3,
      failed: 5,
      cancelled: 1,
      medianDurationMs: 20,
      topFailures: [
        { code: "qa_failed", count: 2 },
        { code: "provider_saturated", count: 1 },
        { code: "rolled_back", count: 1 },
      ],
    });
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it("splits publishes by status and counts gallery unpublishes inside the window only", () => {
    const deployments = [
      { projectId: "a", status: "ready", createdAt: START },
      { projectId: "a", status: "ready", createdAt: START, rolledBackFrom: "d0" },
      { projectId: "b", status: "error", createdAt: START },
      { projectId: "c", status: "building", createdAt: START },
    ];
    const gallery = [
      { isPublished: false, unpublishedAt: START },
      { isPublished: false, unpublishedAt: END },
      { isPublished: false, unpublishedAt: START - 1 },
      { isPublished: true },
    ];
    expect(aggregatePublishes(deployments, gallery, current)).toEqual({
      count: 4,
      ready: 2,
      error: 1,
      distinctProjects: 3,
      rollbacks: 1,
      unpublishes: 1,
    });
  });

  it("treats one x402 key as one new wallet account and ignores connector grants", () => {
    const keys = [
      { userId: "x402:0xa", createdAt: START },
      { userId: "x402:0xa", createdAt: START },
      { userId: "ext-1", createdAt: START },
      { userId: "ext-2", createdAt: START, oauthClientId: "client-1" },
    ];
    expect(aggregateAccounts(keys)).toEqual({ apiKeysCreated: 3, walletAccounts: 1 });
  });
});

describe("opsDigest.weekly", () => {
  it("returns zeros for an empty week", async () => {
    const t = harness();
    const result = await t.query(internal.opsDigest.weekly, current);
    expect(result).toEqual({
      window: current,
      truncated: false,
      payments: { count: 0, credits: 0, distinctPayers: 0 },
      builds: { started: 0, completed: 0, failed: 0, cancelled: 0, medianDurationMs: null, topFailures: [] },
      publishes: { count: 0, ready: 0, error: 0, distinctProjects: 0, rollbacks: 0, unpublishes: 0 },
      accounts: { apiKeysCreated: 0, walletAccounts: 0 },
    });
  });

  it("includes the window start, excludes the window end, and separates the week before", async () => {
    const t = harness();
    await seedTopup(t, START);
    await seedTopup(t, END - 1);
    await seedTopup(t, END); // next week
    await seedTopup(t, START - 1); // week before
    await seedReceipt(t, START);
    await seedReceipt(t, END, { terminalStatus: "failed", buildOutcome: "failed" });
    await seedReceipt(t, START - DAY, { terminalStatus: "cancelled" });
    await seedDeployment(t, START);
    await seedDeployment(t, END - 1, { status: "error", projectId: "p2" });
    await seedDeployment(t, END);
    await seedGallery(t, { isPublished: false, unpublishedAt: START + DAY });
    await seedGallery(t, { isPublished: false, unpublishedAt: START - DAY });
    await seedGallery(t); // still published
    await seedKey(t, START, { userId: "x402:0xabc" });
    await seedKey(t, END - 1);
    await seedKey(t, START - 1);

    const now = await t.query(internal.opsDigest.weekly, current);
    expect(now.payments).toEqual({ count: 2, credits: 400, distinctPayers: 1 });
    expect(now.builds).toMatchObject({ started: 1, completed: 1, failed: 0, cancelled: 0, medianDurationMs: 60_000 });
    expect(now.publishes).toEqual({ count: 2, ready: 1, error: 1, distinctProjects: 2, rollbacks: 0, unpublishes: 1 });
    expect(now.accounts).toEqual({ apiKeysCreated: 2, walletAccounts: 1 });

    const before = await t.query(internal.opsDigest.weekly, previous);
    expect(before.payments.count).toBe(1);
    expect(before.builds).toMatchObject({ started: 1, cancelled: 1, completed: 0 });
    expect(before.publishes).toMatchObject({ count: 0, unpublishes: 1 });
    expect(before.accounts).toEqual({ apiKeysCreated: 1, walletAccounts: 0 });
  });

  it("rejects an inverted window", async () => {
    const t = harness();
    await expect(t.query(internal.opsDigest.weekly, { start: END, end: START })).rejects.toThrow(/window/);
  });
});
