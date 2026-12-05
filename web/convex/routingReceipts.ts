import { internalMutation, internalQuery } from "./_generated/server";
import { v } from "convex/values";

export const ROUTING_RECEIPT_CONTRACT_VERSION = 4;

const args = {
  receiptKey: v.string(),
  sessionId: v.string(),
  projectId: v.optional(v.string()),
  trafficClass: v.optional(v.union(v.literal("organic"), v.literal("qa"))),
  buildNumber: v.number(),
  at: v.number(),
  recordVersion: v.number(),
  recordStage: v.number(),
  completedAt: v.optional(v.number()),
  phase: v.optional(v.string()),
  routingReason: v.optional(v.string()),
  routerMode: v.string(),
  canaryEnrolled: v.boolean(),
  routerApplied: v.boolean(),
  deterministicModel: v.optional(v.string()),
  recommendedModel: v.optional(v.string()),
  selectedModel: v.optional(v.string()),
  actualModel: v.optional(v.string()),
  semanticStatus: v.string(),
  semanticError: v.optional(v.string()),
  semanticLatencyMs: v.optional(v.number()),
  sourceInputBytes: v.optional(v.number()),
  inputBytes: v.optional(v.number()),
  inputTruncated: v.optional(v.boolean()),
  queueWaitMs: v.optional(v.number()),
  buildExecutionMs: v.optional(v.number()),
  terminalStatus: v.optional(v.string()),
  qaPassed: v.optional(v.boolean()),
  buildOutcome: v.optional(v.string()),
  qaResult: v.optional(v.string()),
  capacityOverflow: v.optional(v.string()),
  providerFallback: v.boolean(),
  policyOverrideReason: v.optional(v.string()),
};

export const upsert = internalMutation({
  args,
  handler: async (ctx, incoming) => {
    const existing = await ctx.db
      .query("routingReceipts")
      .withIndex("by_receiptKey", (q) => q.eq("receiptKey", incoming.receiptKey))
      .unique();

    if (existing) {
      const isOlder = incoming.recordVersion < existing.recordVersion
        || (
          incoming.recordVersion === existing.recordVersion
          && incoming.recordStage <= existing.recordStage
        );
      if (isOlder) return { applied: false, id: existing._id };
      await ctx.db.patch(existing._id, { ...incoming, updatedAt: Date.now() });
      return { applied: true, id: existing._id };
    }

    const id = await ctx.db.insert("routingReceipts", {
      ...incoming,
      updatedAt: Date.now(),
    });
    return { applied: true, id };
  },
});

export const contractVersion = internalQuery({
  args: {},
  handler: async (ctx) => {
    await ctx.db.query("routingReceipts").withIndex("by_at").take(1);
    return { version: ROUTING_RECEIPT_CONTRACT_VERSION, table: "routingReceipts" };
  },
});
