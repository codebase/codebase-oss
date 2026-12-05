import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

describe("accountSettings", () => {
  async function seedModelPricing(t: any) {
    await t.mutation(api.modelPricing.upsert, {
      modelId: "minimax-m2.7",
      provider: "codebase",
      inputCostPerMtok: 0.3,
      outputCostPerMtok: 1.2,
      isCheap: true,
      isFree: false,
    });
    await t.mutation(api.modelPricing.upsert, {
      modelId: "qwen3.5-plus",
      provider: "qwen",
      inputCostPerMtok: 0.4,
      outputCostPerMtok: 2.4,
      isCheap: false,
      isFree: false,
    });
    await t.mutation(api.modelPricing.upsert, {
      modelId: "zai-glm-4.7",
      provider: "cerebras",
      inputCostPerMtok: 2.25,
      outputCostPerMtok: 2.75,
      isCheap: false,
      isFree: false,
    });
    await t.mutation(api.modelPricing.upsert, {
      modelId: "gpt-5.2-codex",
      provider: "openai",
      inputCostPerMtok: 1.75,
      outputCostPerMtok: 14,
      isCheap: false,
      isFree: false,
    });
  }

  it("get returns merged user, preferences, and billing defaults", async () => {
    const t = testAs("acct-1");
    await t.mutation(api.users.getOrCreate, {
      externalId: "acct-1",
      name: "Account User",
      email: "acct@test.com",
    });

    const result = await t.query(api.accountSettings.get, { externalId: "acct-1" });
    expect(result.user.name).toBe("Account User");
    expect(result.preferences.theme).toBe("dark");
    expect(result.billing.planId).toBe("free");
    expect(result.billing).toMatchObject({ monthlyCredits: 1000, planCredits: 1000, creditsRemaining: 1000 });
  });

  it("returns the allowance even when a free account has exhausted its credits", async () => {
    const t = testAs("empty-credits");
    await t.mutation(api.users.getOrCreate, { externalId: "empty-credits" });
    await t.mutation(internal.credits.ensureUser, { userId: "empty-credits" });
    await t.run(async (ctx) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", q => q.eq("userId", "empty-credits")).unique();
      await ctx.db.patch(row!._id, { creditsRemaining: 0 });
    });
    const result = await t.query(api.accountSettings.get, {});
    expect(result.billing).toMatchObject({ monthlyCredits: 1000, planCredits: 0, creditsRemaining: 0 });
  });

  it("keeps the configured allowance separate from purchased credits", async () => {
    const t = testAs("topup-credits");
    await t.mutation(api.users.getOrCreate, { externalId: "topup-credits" });
    await t.mutation(internal.credits.ensureUser, { userId: "topup-credits" });
    await t.mutation(internal.plans.seed, {});
    await t.run(async (ctx) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", q => q.eq("userId", "topup-credits")).unique();
      await ctx.db.patch(row!._id, { planId: "pro", creditsRemaining: 20, purchasedCredits: 500 });
      const plan = await ctx.db.query("plans").withIndex("by_planId", q => q.eq("planId", "pro")).unique();
      await ctx.db.patch(plan!._id, { monthlyCredits: 12345 });
    });
    const result = await t.query(api.accountSettings.get, {});
    expect(result.billing).toMatchObject({ monthlyCredits: 12345, planCredits: 20, purchasedCredits: 500, creditsRemaining: 520 });
  });

  it("uses the existing credit-service plan fallback before plans are seeded", async () => {
    const t = testAs("unseeded-paid");
    await t.mutation(api.users.getOrCreate, { externalId: "unseeded-paid" });
    await t.mutation(internal.credits.ensureUser, { userId: "unseeded-paid" });
    await t.run(async (ctx) => {
      const row = await ctx.db.query("userCredits").withIndex("by_userId", q => q.eq("userId", "unseeded-paid")).unique();
      await ctx.db.patch(row!._id, { planId: "pro", creditsRemaining: 0 });
    });
    const result = await t.query(api.accountSettings.get, {});
    expect(result.billing).toMatchObject({ monthlyCredits: 25000, planCredits: 0, creditsRemaining: 0 });
  });

  it("updateProfile patches allowed fields", async () => {
    const t = testAs("acct-2");
    await t.mutation(api.users.getOrCreate, {
      externalId: "acct-2",
      name: "Before",
    });

    await t.mutation(api.accountSettings.updateProfile, {
      externalId: "acct-2",
      name: "After",
      avatarUrl: "https://example.com/avatar.png",
    });

    const result = await t.query(api.accountSettings.get, { externalId: "acct-2" });
    expect(result.user.name).toBe("After");
    expect(result.user.avatarUrl).toBe("https://example.com/avatar.png");
  });

  it("updatePreferences saves extended settings fields", async () => {
    const t = testAs("acct-3");
    await seedModelPricing(t);
    const userId = await t.mutation(api.users.getOrCreate, {
      externalId: "acct-3",
      name: "Prefs",
    });

    await t.mutation(api.accountSettings.updatePreferences, {
      externalId: "acct-3",
      theme: "light",
      language: "ja",
      chatPosition: "right",
      rtl: false,
      sidebarCollapsed: true,
      editorFont: "Fira Code",
      editorFontSize: 16,
      defaultModel: "gpt-5.2-codex",
      fallbackModel: "qwen3.5-plus",
      autoSelectCheapest: true,
      preferOpenWeight: false,
      showModelCost: true,
      showThinkingTokens: true,
      notifyDeploySuccess: false,
      notifyDeployFailure: true,
      notifyDomainStatus: false,
      notifyInvoiceFailures: true,
      notifySecurityAlerts: true,
      notifyIncidentEmails: false,
    });

    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs).toMatchObject({
      theme: "light",
      language: "ja",
      chatPosition: "right",
      sidebarCollapsed: true,
      editorFont: "Fira Code",
      editorFontSize: 16,
      defaultModel: "gpt-5.2-codex",
      autoSelectCheapest: true,
      showThinkingTokens: true,
      notifyDeploySuccess: false,
      notifyDomainStatus: false,
      notifyIncidentEmails: false,
    });
  });

  it("get falls back to email identity lookup", async () => {
    const t = testAs("lookup@test.com");
    await t.mutation(api.users.getOrCreate, {
      externalId: "oauth-user-1",
      email: "lookup@test.com",
      name: "Lookup User",
    });

    const result = await t.query(api.accountSettings.get, { externalId: "lookup@test.com" });
    expect(result.user.externalId).toBe("oauth-user-1");
    expect(result.user.email).toBe("lookup@test.com");
  });

  it("updateProfile rejects invalid avatar urls", async () => {
    const t = testAs("acct-4");
    await t.mutation(api.users.getOrCreate, {
      externalId: "acct-4",
      name: "Avatar User",
    });

    await expect(
      t.mutation(api.accountSettings.updateProfile, {
        externalId: "acct-4",
        name: "Avatar User",
        avatarUrl: "javascript:alert(1)",
      })
    ).rejects.toThrow("Avatar URL must be a valid http or https URL");
  });

  it("updatePreferences normalizes unsupported values to safe defaults", async () => {
    const t = testAs("acct-5");
    await seedModelPricing(t);
    const userId = await t.mutation(api.users.getOrCreate, {
      externalId: "acct-5",
      name: "Normalize User",
    });

    await t.mutation(api.accountSettings.updatePreferences, {
      externalId: "acct-5",
      theme: "dark",
      language: " EN ",
      chatPosition: "left",
      rtl: false,
      sidebarCollapsed: false,
      editorFont: "Comic Sans",
      editorFontSize: 99,
      defaultModel: "non-existent-model",
      fallbackModel: "also-missing",
      autoSelectCheapest: false,
      preferOpenWeight: true,
      showModelCost: true,
      showThinkingTokens: false,
      notifyDeploySuccess: true,
      notifyDeployFailure: true,
      notifyDomainStatus: true,
      notifyInvoiceFailures: true,
      notifySecurityAlerts: true,
      notifyIncidentEmails: true,
    });

    const prefs = await t.query(api.preferences.get, { userId });
    expect(prefs).toMatchObject({
      language: "en",
      editorFont: "JetBrains Mono",
      editorFontSize: 24,
      defaultModel: "minimax-m2.7",
      fallbackModel: "zai-glm-4.7",
    });
  });

  it("exports a privacy snapshot and records the export request", async () => {
    const t = testAs("privacy-export-1");
    await t.mutation(api.users.getOrCreate, {
      externalId: "privacy-export-1",
      email: "privacy-export@test.com",
      name: "Privacy Export",
    });

    const snapshot = await t.mutation(api.accountSettings.exportPrivacySnapshot, {
      externalId: "privacy-export-1",
    });

    expect(snapshot.account.email).toBe("privacy-export@test.com");
    expect(snapshot.retentionNotice).toMatch(/billing records/);
    expect(snapshot.counts).toMatchObject({
      projects: 0,
      builds: 0,
      referralEvents: 0,
      priorPrivacyRequests: 0,
    });

    const secondSnapshot = await t.mutation(api.accountSettings.exportPrivacySnapshot, {
      externalId: "privacy-export-1",
    });
    expect(secondSnapshot.counts.priorPrivacyRequests).toBe(1);
  });

  it("records reviewed account deletion requests after DELETE confirmation", async () => {
    const t = testAs("privacy-delete-1");
    await t.mutation(api.users.getOrCreate, {
      externalId: "privacy-delete-1",
      name: "Privacy Delete",
    });

    await expect(
      t.mutation(api.accountSettings.requestAccountDeletion, {
        externalId: "privacy-delete-1",
        confirmation: "delete",
      })
    ).rejects.toThrow("Type DELETE");

    const request = await t.mutation(api.accountSettings.requestAccountDeletion, {
      externalId: "privacy-delete-1",
      confirmation: "DELETE",
      reason: "Leaving",
    });

    expect(request.status).toBe("pending_review");
    expect(request.retentionNotice).toMatch(/audit logs/);

    const snapshot = await t.mutation(api.accountSettings.exportPrivacySnapshot, {
      externalId: "privacy-delete-1",
    });
    expect(snapshot.counts.priorPrivacyRequests).toBe(1);
  });
});
