import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { ROUTING_RECEIPT_CONTRACT_VERSION } from "../routingReceipts";
import { testAnon } from "./auth.helpers";

const BASE_RECEIPT = {
  receiptKey: "session-1:1:1000",
  sessionId: "session-1",
  projectId: "project-1",
  trafficClass: "organic" as const,
  buildNumber: 1,
  at: 1000,
  recordVersion: 1000,
  recordStage: 0,
  phase: "initial",
  routingReason: "visual-build",
  routerMode: "shadow",
  canaryEnrolled: false,
  routerApplied: false,
  deterministicModel: "d4f",
  recommendedModel: "q27fp8",
  selectedModel: "d4f",
  actualModel: "d4f",
  semanticStatus: "ok",
  semanticLatencyMs: 80,
  providerFallback: false,
};

async function storedReceipt(t: ReturnType<typeof testAnon>) {
  return await t.run(async (ctx: any) => ctx.db
    .query("routingReceipts")
    .withIndex("by_receiptKey", (q: any) => q.eq("receiptKey", BASE_RECEIPT.receiptKey))
    .unique());
}

describe("routingReceipts.upsert", () => {
  it("exposes a deploy-order contract probe after the table and functions are live", async () => {
    const t = testAnon();
    await expect(t.query(internal.routingReceipts.contractVersion, {})).resolves.toEqual({
      version: ROUTING_RECEIPT_CONTRACT_VERSION,
      table: "routingReceipts",
    });
  });

  it("does not let a reordered incomplete write overwrite a finalized receipt", async () => {
    const t = testAnon();
    const terminal = {
      ...BASE_RECEIPT,
      recordVersion: 5000,
      recordStage: 3,
      completedAt: 5000,
      queueWaitMs: 250,
      buildExecutionMs: 3750,
      terminalStatus: "completed",
      qaPassed: true,
      buildOutcome: "success",
    };

    const finalized = await t.mutation(internal.routingReceipts.upsert, terminal);
    const stale = await t.mutation(internal.routingReceipts.upsert, {
      ...BASE_RECEIPT,
      recordVersion: 2000,
      recordStage: 1,
      queueWaitMs: 999999,
    });

    expect(finalized.applied).toBe(true);
    expect(stale.applied).toBe(false);
    expect(await storedReceipt(t)).toMatchObject({
      trafficClass: "organic",
      routingReason: "visual-build",
      recordVersion: 5000,
      recordStage: 3,
      completedAt: 5000,
      queueWaitMs: 250,
      terminalStatus: "completed",
      qaPassed: true,
    });
  });

  it("advances an incomplete receipt once and treats an identical final retry as idempotent", async () => {
    const t = testAnon();
    await t.mutation(internal.routingReceipts.upsert, {
      ...BASE_RECEIPT,
      recordVersion: 2000,
      recordStage: 1,
    });
    const terminal = {
      ...BASE_RECEIPT,
      recordVersion: 5000,
      recordStage: 3,
      completedAt: 5000,
      terminalStatus: "failed",
      qaPassed: false,
    };

    const advanced = await t.mutation(internal.routingReceipts.upsert, terminal);
    const duplicate = await t.mutation(internal.routingReceipts.upsert, terminal);

    expect(advanced.applied).toBe(true);
    expect(duplicate.applied).toBe(false);
    expect(await storedReceipt(t)).toMatchObject(terminal);
  });
});
