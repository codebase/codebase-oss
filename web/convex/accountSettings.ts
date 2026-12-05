import { query, internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { callerExternalId } from "./authHelpers";
import { balancePlanSnapshot } from "./credits";

function isWalletLike(value: string): boolean {
  return /^0x[a-fA-F0-9]{40}$/.test(value);
}

const ALLOWED_EDITOR_FONTS = new Set([
  "JetBrains Mono",
  "Fira Code",
  "IBM Plex Mono",
  "System UI",
]);

const DEFAULT_MODEL = "minimax-m2.7";
const DEFAULT_FALLBACK_MODEL = "zai-glm-4.7";

async function getUserByExternalIdOrThrow(ctx: any, externalId: string) {
  const normalizedExternalId = externalId.trim();

  const userByExternalId = await ctx.db
    .query("users")
    .withIndex("by_externalId", (q: any) => q.eq("externalId", normalizedExternalId))
    .unique();

  if (userByExternalId) {
    return userByExternalId;
  }

  const userByEmail = await ctx.db
    .query("users")
    .withIndex("by_email", (q: any) => q.eq("email", normalizedExternalId))
    .unique();

  if (!userByEmail) {
    throw new Error("User not found");
  }

  return userByEmail;
}

async function getPreferencesByUserId(ctx: any, userId: any) {
  return await ctx.db
    .query("userPreferences")
    .withIndex("by_userId", (q: any) => q.eq("userId", userId))
    .unique();
}

function privacyRetentionNotice() {
  return "Projects, builds, billing records, referrals, and audit logs are reviewed before deletion so legal, tax, fraud-prevention, security, and abuse-response records can be retained when required.";
}

function normalizeLanguage(value: string): string {
  const normalized = value.trim().toLowerCase();
  return normalized || "en";
}

function normalizeAvatarUrl(value?: string): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Avatar URL must use http or https");
    }
    return parsed.toString();
  } catch {
    throw new Error("Avatar URL must be a valid http or https URL");
  }
}

async function getValidModelIds(ctx: any) {
  const rows = await ctx.db.query("modelPricing").collect();
  return new Set(rows.map((row: any) => row.modelId));
}

export const get = query({
  // externalId is accepted for call-site compatibility but IGNORED: a caller can
  // only read THEIR OWN account settings. Reading by arbitrary externalId leaked
  // plan/credits/email/wallet/Stripe linkage for any user (B5). Identity now
  // comes from the verified Convex auth token (the B0 bridge).
  args: { externalId: v.optional(v.string()) },
  handler: async (ctx) => {
    // Identity comes from the verified token, and is null when the request
    // carries none. We do NOT throw on null — this query is called from shared
    // layouts (AppLayout, UserMenu) for logged-out and still-authenticating
    // users, where a throw would break the whole page. Instead we fall through
    // to the empty-defaults payload below. The client `externalId` arg is never
    // used, so the B5 IDOR stays closed either way.
    const externalId = await callerExternalId(ctx);
    const normalizedExternalId = (externalId ?? "").trim();
    const user = normalizedExternalId
      ? ((await ctx.db
          .query("users")
          .withIndex("by_externalId", (q: any) => q.eq("externalId", normalizedExternalId))
          .unique()) ??
        (await ctx.db
          .query("users")
          .withIndex("by_email", (q: any) => q.eq("email", normalizedExternalId))
          .unique()))
      : null;

    if (!user) {
      return {
        user: {
          externalId: normalizedExternalId,
          name: "",
          email: normalizedExternalId.includes("@") ? normalizedExternalId : "",
          avatarUrl: "",
          walletAddress: isWalletLike(normalizedExternalId) ? normalizedExternalId : "",
          createdAt: Date.now(),
        },
        preferences: {
          theme: "dark", language: "en", chatPosition: "left", rtl: false,
          sidebarCollapsed: false, editorFont: "JetBrains Mono", editorFontSize: 14,
          defaultModel: DEFAULT_MODEL, fallbackModel: DEFAULT_FALLBACK_MODEL,
          autoSelectCheapest: false, preferOpenWeight: true,
          showModelCost: true, showThinkingTokens: false,
          notifyDeploySuccess: true, notifyDeployFailure: true,
          notifyDomainStatus: true, notifyInvoiceFailures: true,
          notifySecurityAlerts: true, notifyIncidentEmails: true,
        },
        billing: {
          planId: "free", planName: "Free", priceCents: 0,
          monthlyCredits: balancePlanSnapshot("free").monthlyCredits,
          creditsRemaining: 1000,
          planCredits: 1000,
          periodStart: null, periodEnd: null,
          hasStripeSubscription: false, billingStatus: "active",
        },
        security: {
          authMethod: isWalletLike(normalizedExternalId) ? "wallet" : "oauth",
          providerLabel: isWalletLike(normalizedExternalId) ? "Wallet" : "OAuth",
          walletAddress: isWalletLike(normalizedExternalId) ? normalizedExternalId : "",
        },
      };
    }

    const prefs = await getPreferencesByUserId(ctx, user._id);
    const userCredits = await ctx.db
      .query("userCredits")
      .withIndex("by_userId", (q: any) => q.eq("userId", externalId))
      .unique();

    const plan = userCredits
      ? await ctx.db.query("plans").withIndex("by_planId", (q: any) => q.eq("planId", userCredits.planId)).unique()
      : null;
    const planSnapshot = balancePlanSnapshot(userCredits?.planId ?? "free", plan);

    return {
      user: {
        externalId: user.externalId,
        name: user.name ?? "",
        email: user.email ?? "",
        avatarUrl: user.avatarUrl ?? "",
        walletAddress: user.walletAddress ?? (isWalletLike(user.externalId) ? user.externalId : ""),
        createdAt: user.createdAt,
      },
      preferences: {
        theme: prefs?.theme ?? "dark",
        language: prefs?.language ?? "en",
        chatPosition: prefs?.chatPosition ?? "left",
        rtl: prefs?.rtl ?? false,
        sidebarCollapsed: prefs?.sidebarCollapsed ?? false,
        editorFont: prefs?.editorFont ?? "JetBrains Mono",
        editorFontSize: prefs?.editorFontSize ?? 14,
        defaultModel: prefs?.defaultModel ?? DEFAULT_MODEL,
        fallbackModel: prefs?.fallbackModel ?? DEFAULT_FALLBACK_MODEL,
        autoSelectCheapest: prefs?.autoSelectCheapest ?? false,
        preferOpenWeight: prefs?.preferOpenWeight ?? true,
        showModelCost: prefs?.showModelCost ?? true,
        showThinkingTokens: prefs?.showThinkingTokens ?? false,
        notifyDeploySuccess: prefs?.notifyDeploySuccess ?? true,
        notifyDeployFailure: prefs?.notifyDeployFailure ?? true,
        notifyDomainStatus: prefs?.notifyDomainStatus ?? true,
        notifyInvoiceFailures: prefs?.notifyInvoiceFailures ?? true,
        notifySecurityAlerts: prefs?.notifySecurityAlerts ?? true,
        notifyIncidentEmails: prefs?.notifyIncidentEmails ?? true,
        // Raw (no default): undefined => never decided => show the build-start prompt.
        notifyBuildComplete: prefs?.notifyBuildComplete,
      },
      billing: {
        planId: userCredits?.planId ?? "free",
        planName: plan?.name ?? "Free",
        priceCents: plan?.priceCents ?? 0,
        monthlyCredits: planSnapshot.monthlyCredits,
        planCredits: userCredits ? Math.max(0, userCredits.creditsRemaining) : 1000,
        // Spendable balance: plan grant plus never-expiring purchased credits.
        creditsRemaining: userCredits
          ? Math.max(0, userCredits.creditsRemaining) + Math.max(0, userCredits.purchasedCredits ?? 0)
          : 1000,
        // Purchased credits make a free account a paying one for publishing
        // (backend publishGate.isPublishEntitled); the deploy button mirrors it.
        purchasedCredits: Math.max(0, userCredits?.purchasedCredits ?? 0),
        periodStart: userCredits?.periodStart ?? null,
        periodEnd: userCredits?.periodEnd ?? null,
        hasStripeSubscription: !!user.stripeCustomerId,
        billingStatus: userCredits?.billingStatus ?? "active",
      },
      security: {
        authMethod: isWalletLike(user.externalId) ? "wallet" : "oauth",
        providerLabel: isWalletLike(user.externalId) ? "Wallet" : "OAuth",
        walletAddress: user.walletAddress ?? (isWalletLike(user.externalId) ? user.externalId : ""),
      },
    };
  },
});

// internalMutation: callers must supply admin-key auth via the
// backend tier (web/backend/routes/accountSettings.js). Frontend
// reaches it through POST /api/settings/profile so the externalId
// is derived from the verified NextAuth session, not request body.
export const updateProfile = internalMutation({
  args: {
    externalId: v.string(),
    name: v.string(),
    avatarUrl: v.optional(v.string()),
    walletAddress: v.optional(v.string()),
  },
  handler: async (ctx, { externalId, name, avatarUrl, walletAddress }) => {
    const user = await getUserByExternalIdOrThrow(ctx, externalId);
    const nextName = name.trim();

    if (!nextName) {
      throw new Error("Display name is required");
    }

    const updates: Record<string, unknown> = {
      name: nextName,
      avatarUrl: normalizeAvatarUrl(avatarUrl),
      updatedAt: Date.now(),
    };

    if (walletAddress !== undefined) {
      const trimmed = walletAddress.trim();
      if (trimmed && !isWalletLike(trimmed)) {
        throw new Error("Invalid wallet address — must be a 0x-prefixed 40-hex-char Ethereum address");
      }
      updates.walletAddress = trimmed ? trimmed.toLowerCase() : undefined;
    }

    await ctx.db.patch(user._id, updates);
  },
});

// internalMutation — see updateProfile note.
export const updatePreferences = internalMutation({
  args: {
    externalId: v.string(),
    theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
    language: v.string(),
    chatPosition: v.union(v.literal("left"), v.literal("right")),
    rtl: v.boolean(),
    sidebarCollapsed: v.boolean(),
    editorFont: v.string(),
    editorFontSize: v.number(),
    defaultModel: v.string(),
    fallbackModel: v.string(),
    autoSelectCheapest: v.boolean(),
    preferOpenWeight: v.boolean(),
    showModelCost: v.boolean(),
    showThinkingTokens: v.boolean(),
    notifyDeploySuccess: v.boolean(),
    notifyDeployFailure: v.boolean(),
    notifyDomainStatus: v.boolean(),
    notifyInvoiceFailures: v.boolean(),
    notifySecurityAlerts: v.boolean(),
    notifyIncidentEmails: v.boolean(),
  },
  handler: async (ctx, args) => {
    const user = await getUserByExternalIdOrThrow(ctx, args.externalId);
    const prefs = await getPreferencesByUserId(ctx, user._id);
    const validModelIds = await getValidModelIds(ctx);
    const defaultModel = validModelIds.has(args.defaultModel) ? args.defaultModel : DEFAULT_MODEL;
    const fallbackModel = validModelIds.has(args.fallbackModel) ? args.fallbackModel : DEFAULT_FALLBACK_MODEL;

    if (!validModelIds.has(defaultModel) || !validModelIds.has(fallbackModel)) {
      throw new Error("Model pricing data is missing required default models");
    }

    const patch = {
      theme: args.theme,
      language: normalizeLanguage(args.language),
      chatPosition: args.chatPosition,
      rtl: args.rtl,
      sidebarCollapsed: args.sidebarCollapsed,
      editorFont: ALLOWED_EDITOR_FONTS.has(args.editorFont) ? args.editorFont : "JetBrains Mono",
      editorFontSize: Math.max(12, Math.min(24, args.editorFontSize)),
      defaultModel,
      fallbackModel,
      autoSelectCheapest: args.autoSelectCheapest,
      preferOpenWeight: args.preferOpenWeight,
      showModelCost: args.showModelCost,
      showThinkingTokens: args.showThinkingTokens,
      notifyDeploySuccess: args.notifyDeploySuccess,
      notifyDeployFailure: args.notifyDeployFailure,
      notifyDomainStatus: args.notifyDomainStatus,
      notifyInvoiceFailures: args.notifyInvoiceFailures,
      notifySecurityAlerts: args.notifySecurityAlerts,
      notifyIncidentEmails: args.notifyIncidentEmails,
      updatedAt: Date.now(),
    };

    if (prefs) {
      await ctx.db.patch(prefs._id, patch);
      return;
    }

    await ctx.db.insert("userPreferences", {
      userId: user._id,
      ...patch,
    });
  },
});

export const exportPrivacySnapshot = internalMutation({
  args: { externalId: v.string() },
  handler: async (ctx, { externalId }) => {
    const user = await getUserByExternalIdOrThrow(ctx, externalId);
    const prefs = await getPreferencesByUserId(ctx, user._id);
    const [
      userCredits,
      projects,
      workspaces,
      sessions,
      usageRows,
      referralEvents,
      projectDomains,
      apiKeys,
      credentialRows,
      deletionRequests,
    ] = await Promise.all([
      ctx.db.query("userCredits").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).unique(),
      ctx.db.query("projects").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).collect(),
      ctx.db.query("workspaces").withIndex("by_userId", (q: any) => q.eq("userId", user._id)).collect(),
      ctx.db.query("sessions").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).collect(),
      ctx.db.query("usageLog").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).collect(),
      ctx.db.query("referralEvents").withIndex("by_referrer_type", (q: any) => q.eq("referrerId", user._id)).collect(),
      ctx.db.query("projectDomains").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).collect(),
      ctx.db.query("apiKeys").withIndex("by_user", (q: any) => q.eq("userId", externalId)).collect(),
      ctx.db.query("credentialVault").withIndex("by_userId", (q: any) => q.eq("userId", externalId)).collect(),
      ctx.db.query("privacyRequests").withIndex("by_userId", (q: any) => q.eq("userId", user._id)).collect(),
    ]);

    const snapshot = {
      exportedAt: Date.now(),
      retentionNotice: privacyRetentionNotice(),
      account: {
        externalId: user.externalId,
        name: user.name ?? "",
        email: user.email ?? "",
        avatarUrl: user.avatarUrl ?? "",
        walletAddress: user.walletAddress ?? "",
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
      },
      preferences: prefs ?? null,
      billing: userCredits
        ? {
            planId: userCredits.planId,
            creditsRemaining: userCredits.creditsRemaining,
            purchasedCredits: userCredits.purchasedCredits ?? 0,
            billingStatus: userCredits.billingStatus,
            periodStart: userCredits.periodStart ?? null,
            periodEnd: userCredits.periodEnd ?? null,
            hasStripeCustomer: Boolean(user.stripeCustomerId),
            hasStripeSubscription: Boolean(user.stripeSubscriptionId),
          }
        : null,
      counts: {
        projects: projects.length,
        workspaces: workspaces.length,
        builds: sessions.length,
        usageLogRows: usageRows.length,
        referralEvents: referralEvents.length,
        domains: projectDomains.length,
        apiKeys: apiKeys.length,
        credentials: credentialRows.length,
        priorPrivacyRequests: deletionRequests.length,
      },
      projects: projects.map((project: any) => ({
        projectId: project.projectId,
        uuid: project.uuid,
        name: project.name ?? "",
        slug: project.slug,
        status: project.status,
        visibility: project.visibility,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      })),
    };

    await ctx.db.insert("privacyRequests", {
      userId: user._id,
      externalId,
      requestType: "export",
      status: "completed",
      requestedAt: Date.now(),
      completedAt: Date.now(),
      retentionNotice: snapshot.retentionNotice,
      snapshot: {
        counts: snapshot.counts,
        exportedAt: snapshot.exportedAt,
      },
    });

    return snapshot;
  },
});

export const requestAccountDeletion = internalMutation({
  args: {
    externalId: v.string(),
    confirmation: v.string(),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { externalId, confirmation, reason }) => {
    if (confirmation.trim() !== "DELETE") {
      throw new Error("Type DELETE to request account deletion");
    }

    const user = await getUserByExternalIdOrThrow(ctx, externalId);
    const now = Date.now();
    const id = await ctx.db.insert("privacyRequests", {
      userId: user._id,
      externalId,
      requestType: "delete_account",
      status: "pending_review",
      requestedAt: now,
      confirmation: "DELETE",
      reason: reason?.trim() || undefined,
      retentionNotice: privacyRetentionNotice(),
    });

    await ctx.db.patch(user._id, {
      adminNotes: [
        user.adminNotes,
        `Account deletion requested ${new Date(now).toISOString()}; review projects, builds, billing records, referrals, and audit logs before destructive cleanup.`,
      ].filter(Boolean).join("\n"),
      updatedAt: now,
    });

    return {
      requestId: id,
      status: "pending_review",
      requestedAt: now,
      retentionNotice: privacyRetentionNotice(),
    };
  },
});
