import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  // ─── User Profiles ────────────────────────────────────────────────────
  // Unified user identity: NextAuth/OAuth external login + optional wallet
  users: defineTable({
    externalId: v.string(), // NextAuth provider ID
    name: v.optional(v.string()),
    email: v.optional(v.string()),
    avatarUrl: v.optional(v.string()),
    walletAddress: v.optional(v.string()),
    prefs: v.optional(v.any()), // Legacy catch-all prefs
    // ─── Stripe Billing (Q-9) ────────────────────────────────────────
    stripeCustomerId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    // event.created (seconds) of the newest subscription-lifecycle webhook
    // applied. Stripe delivers out of order; an older event must not undo a
    // newer one (launch T1.8).
    subscriptionEventAt: v.optional(v.number()),
    // ─── Matrix Chat Identity ─────────────────────────────────────────
    matrixUserId: v.optional(v.string()), // legacy Matrix identity denormalization (chat stack removed)
    // ─── Referral Attribution ──────────────────────────────────────────
    invitedByUserId: v.optional(v.id("users")),
    invitedViaCode: v.optional(v.string()),
    invitedAt: v.optional(v.number()),
    // ─── Admin role (feature-admin-business-panel) ────────────────────
    // Gated access to /admin. Only hydrated for operators.
    role: v.optional(v.string()), // "founder" | "admin" | "staff"
    adminNotes: v.optional(v.string()),
    // ─── Per-influencer deal terms ────────────────────────────────────
    // Overrides of the `referralConfig` singleton for one referrer.
    // Influencer deals are negotiated one at a time, so a single global
    // row cannot express "Alice gets 2000 a conversion, vesting in 7 days".
    // Every field is optional; an absent field falls back to the global
    // config, so terms stay a diff rather than a frozen copy.
    influencerTerms: v.optional(
      v.object({
        conversionReward: v.optional(v.number()),
        hostingReward: v.optional(v.number()),
        attributionWindowDays: v.optional(v.number()),
        dailyRewardCapPerReferrer: v.optional(v.number()),
        vestingDays: v.optional(v.number()),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_externalId", ["externalId"])
    .index("by_email", ["email"])
    .index("by_walletAddress", ["walletAddress"])
    .index("by_stripeCustomerId", ["stripeCustomerId"])
    .index("by_role", ["role"]),

  // ─── Waitlist (GTM foundation gate) ──────────────────────────────────
  // Pre-launch capture: qualified entries feed the founder invite chain
  // (gtm-007 sequence, gtm-011 gate threshold of 75 qualified users).
  waitlist: defineTable({
    email: v.string(), // normalized lowercase
    source: v.optional(v.string()), // page/campaign that captured the signup
    referrer: v.optional(v.string()),
    status: v.string(), // "pending" | "confirmed" | "invited"
    createdAt: v.number(),
  }).index("by_email", ["email"]),

  // Singleton status counters for the waitlist, maintained on join and on
  // status change, so the public count reads one row instead of the table.
  waitlistCounts: defineTable({
    key: v.literal("main"),
    total: v.number(),
    pending: v.number(),
    confirmed: v.number(),
    invited: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // ─── User Preferences ────────────────────────────────────────────────
  userPreferences: defineTable({
    userId: v.id("users"),
    theme: v.union(v.literal("light"), v.literal("dark"), v.literal("system")),
    language: v.string(),
    chatPosition: v.union(v.literal("left"), v.literal("right")),
    rtl: v.boolean(),
    sidebarCollapsed: v.boolean(),
    editorFont: v.optional(v.string()),
    editorFontSize: v.optional(v.number()),
    defaultModel: v.optional(v.string()),
    fallbackModel: v.optional(v.string()),
    autoSelectCheapest: v.optional(v.boolean()),
    preferOpenWeight: v.optional(v.boolean()),
    showModelCost: v.optional(v.boolean()),
    showThinkingTokens: v.optional(v.boolean()),
    notifyDeploySuccess: v.optional(v.boolean()),
    notifyDeployFailure: v.optional(v.boolean()),
    notifyDomainStatus: v.optional(v.boolean()),
    notifyInvoiceFailures: v.optional(v.boolean()),
    notifySecurityAlerts: v.optional(v.boolean()),
    notifyIncidentEmails: v.optional(v.boolean()),
    // Notify the user when a build finishes (web push + email). Tri-state:
    // undefined = never asked (show the one-time build-start prompt),
    // true = notify, false = "don't ask again / off".
    notifyBuildComplete: v.optional(v.boolean()),
    updatedAt: v.number(),
  }).index("by_userId", ["userId"]),

  privacyRequests: defineTable({
    userId: v.id("users"),
    externalId: v.string(),
    requestType: v.union(v.literal("export"), v.literal("delete_account")),
    status: v.union(v.literal("completed"), v.literal("pending_review")),
    requestedAt: v.number(),
    completedAt: v.optional(v.number()),
    confirmation: v.optional(v.string()),
    reason: v.optional(v.string()),
    retentionNotice: v.string(),
    snapshot: v.optional(v.any()),
  })
    .index("by_userId", ["userId"])
    .index("by_externalId", ["externalId"])
    .index("by_status", ["status"]),

  // ─── Workspaces (UUID-routed) ─────────────────────────────────────────
  workspaces: defineTable({
    uuid: v.string(), // crypto.randomUUID() — used in URL /workspace/[uuid]
    name: v.string(),
    description: v.optional(v.string()),
    folderId: v.optional(v.id("folders")),
    userId: v.id("users"),
    visibility: v.union(v.literal("private"), v.literal("public")),
    // Link back to the Express-side project/session for build state
    expressProjectId: v.optional(v.string()),
    expressSessionId: v.optional(v.string()),
    lastModel: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_uuid", ["uuid"])
    .index("by_userId", ["userId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"])
    .index("by_folderId", ["folderId"]),

  // ─── Folders (hierarchical project organization) ──────────────────────
  folders: defineTable({
    name: v.string(),
    parentId: v.optional(v.string()),
    userId: v.string(),
    isSystem: v.optional(v.boolean()),   // true for Drafts/History (can't delete)
    sortOrder: v.optional(v.number()),   // display ordering
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_parentId", ["parentId"]),

  // ─── Favorites ────────────────────────────────────────────────────────
  favorites: defineTable({
    userId: v.string(),
    targetType: v.union(v.literal("workspace"), v.literal("chat"), v.literal("project")),
    targetId: v.string(),
    label: v.string(),
    createdAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_targetId", ["userId", "targetId"]),

  // ─── Recent Chats ────────────────────────────────────────────────────
  recentChats: defineTable({
    userId: v.id("users"),
    workspaceUuid: v.string(),
    chatId: v.string(), // Express session ID
    title: v.string(),
    lastMessage: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_userId_updatedAt", ["userId", "updatedAt"])
    .index("by_userId_chatId", ["userId", "chatId"]),

  // ═══════════════════════════════════════════════════════════════════════
  // BACKEND STATE — persistence for the build pipeline (replaces Redis + disk)
  // ═══════════════════════════════════════════════════════════════════════

  // ─── Sessions (Build State) ───────────────────────────────────────────
  // Replaces: in-memory Map + Redis cb:session:* + .codebase-metadata.json
  sessions: defineTable({
    sessionId: v.string(),
    userId: v.string(),
    projectId: v.string(),
    projectDir: v.string(),
    model: v.string(),
    provider: v.string(),
    state: v.string(), // idle | running | waiting_answer
    projectType: v.string(), // static | built-frontend | node-backend | fullstack
    originalPrompt: v.string(),
    qaHistory: v.array(v.object({ questionId: v.string(), questionText: v.string(), answer: v.string(), isCustom: v.optional(v.boolean()) })),
    questionHistory: v.optional(v.array(v.any())),
    questionCount: v.number(),
    lastQuestion: v.optional(v.any()),
    currentPlan: v.optional(v.string()),
    chatHistory: v.array(v.object({ role: v.string(), content: v.string() })),
    followUpHistory: v.array(v.any()),
    buildCount: v.number(),
    buildLedger: v.array(v.any()),
    buildLogEntries: v.optional(v.array(v.any())),
    toolExecutionLog: v.optional(v.array(v.any())),
    published: v.boolean(),
    forkedFrom: v.optional(v.string()),
    templateTitle: v.optional(v.string()),
    buildCompleted: v.boolean(),
    buildStage: v.optional(v.number()), // 0=idle, 1=scaffolding, 2=generating, 3=validating, 4=complete
    lastActivity: v.number(),
    // Session listing fields
    name: v.optional(v.string()),
    messages: v.optional(v.any()), // JSON snapshot for tRPC sessions.list
    projectPath: v.optional(v.string()),
    // Compressed history blob (LZ4) — see web/convex/compactHistory.ts
    compressedHistoryId: v.optional(v.id("_storage")),
    compressedHistoryCount: v.optional(v.number()), // # messages in the blob
    compressedHistoryCutoff: v.optional(v.number()), // newest timestamp in the blob
  })
    .index("by_sessionId", ["sessionId"])
    .index("by_userId", ["userId"])
    .index("by_userId_lastActivity", ["userId", "lastActivity"])
    // Global recency — the operator session inspector (/admin/sessions) lists
    // across all users, which the by_userId variants can't serve.
    .index("by_lastActivity", ["lastActivity"]),

  // Compact, monotonic source of truth for router launch observability.
  // Prompts and generated content are deliberately excluded.
  routingReceipts: defineTable({
    receiptKey: v.string(),
    sessionId: v.string(),
    projectId: v.optional(v.string()),
    trafficClass: v.optional(v.union(v.literal("organic"), v.literal("qa"))),
    buildNumber: v.number(),
    at: v.number(),
    recordVersion: v.number(),
    recordStage: v.number(),
    updatedAt: v.number(),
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
  })
    .index("by_receiptKey", ["receiptKey"])
    .index("by_at", ["at"])
    .index("by_trafficClass_at", ["trafficClass", "at"])
    .index("by_sessionId_at", ["sessionId", "at"]),

  // ─── Messages (Conversation History) ──────────────────────────────────
  // Replaces: CONVERSATION.md
  messages: defineTable({
    sessionId: v.string(),
    role: v.string(), // user | assistant | system | tool
    content: v.optional(v.string()),
    toolCalls: v.optional(v.any()),
    toolCallId: v.optional(v.string()),
    name: v.optional(v.string()),
    timestamp: v.number(),
  })
    .index("by_sessionId", ["sessionId"])
    .index("by_sessionId_timestamp", ["sessionId", "timestamp"]),

  // ─── Projects (Metadata) ─────────────────────────────────────────────
  // Replaces: filesystem scanning
  // Each project gets a UUID for shareable URLs: /project/[uuid]
  projects: defineTable({
    projectId: v.string(), // base36 timestamp
    uuid: v.string(), // crypto.randomUUID() — shareable URL stub
    userId: v.string(),
    sessionId: v.string(),
    name: v.optional(v.string()),
    slug: v.string(), // kebab-case from prompt
    originalPrompt: v.optional(v.string()),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    projectDir: v.string(),
    type: v.string(), // static | built-frontend | node-backend | fullstack | nextjs
    status: v.string(), // created | building | completed | failed
    visibility: v.union(v.literal("private"), v.literal("unlisted"), v.literal("public")),
    galleryListed: v.optional(v.boolean()),    // Show in public gallery (only when public)
    version: v.optional(v.string()),           // Semver version string (e.g. "1.0.0")
    fileCount: v.optional(v.number()),
    buildCount: v.optional(v.number()),
    // ─── Project Management Fields ──────────────────────────────────
    folderId: v.optional(v.string()),          // Parent folder for organization
    chatCount: v.optional(v.number()),         // Number of chats in project
    activeChatId: v.optional(v.string()),      // Most recent active chat
    contextMd: v.optional(v.string()),         // CONTEXT.md content
    rulesMd: v.optional(v.string()),           // RULES.md content
    // ─── Git Repository Sync ──────────────────────────────────────────
    gitRepoUrl: v.optional(v.string()),        // Remote repo URL (github/gitlab/etc)
    gitProvider: v.optional(v.string()),       // github | gitlab | bitbucket | custom
    gitBranch: v.optional(v.string()),         // Default branch to sync (e.g. "main")
    // gitToken: removed — PATs must not be stored as plaintext (see devsecops.md)
    // Re-add with vault-backed encryption via feature-workspace-encrypt.md
    gitLastSyncAt: v.optional(v.number()),     // Timestamp of last sync
    gitSyncStatus: v.optional(v.string()),     // idle | syncing | success | error
    gitSyncError: v.optional(v.string()),      // Last error message if sync failed
    isTemplate: v.optional(v.boolean()),       // Published as a reusable template
    templateDescription: v.optional(v.string()), // Description for template listing
    forkedFrom: v.optional(v.string()),        // Source project UUID if forked
    forkCount: v.optional(v.number()),         // Times this template was forked/used
    // ─── Validator-as-Gate (see feature-workspace-validatorAsAGate.md) ──
    // Any scaffold id (matches the sessions table fields below). Adding a
    // scaffold — Base Apps included — needs no schema edit; the build pipeline
    // validates ids and falls back to scaffold-vanilla for anything unknown.
    scaffoldId: v.optional(v.string()),
    // Farcaster domain-manifest signature (JSON Farcaster Signature, base64url
    // parts) the owner produced with their own Farcaster account for the
    // published site's domain. Public by nature: it is served verbatim in
    // /.well-known/farcaster.json. Absent until the owner signs; the manifest
    // is still generated without it.
    farcasterAccountAssociation: v.optional(v.object({
      header: v.string(),
      payload: v.string(),
      signature: v.string(),
    })),
    // The owner's own Base builder code (`bc_…`, from base.dev → Builder
    // Codes). Injected as NEXT_PUBLIC_BUILDER_CODE at publish next to the
    // platform code so the ERC-8021 suffix attributes the app's transactions
    // to its builder. Public: it is appended to every transaction's calldata.
    builderCode: v.optional(v.string()),
    latestBuildId: v.optional(v.string()),     // Set at build-start for race protection in setPreviewState
    // Discriminated union — type system enforces that 'ready' has entry/baseDir,
    // 'failed' has error, and building/failed may carry lastReady so reconnects
    // can keep showing the last known-good preview while the current build is
    // still non-ready. The frontend subscribes via useQuery(api.projects.get).
    previewState: v.optional(v.union(
      v.object({
        status: v.literal("building"),
        buildId: v.string(),
        validatedAt: v.number(),
        lastReady: v.optional(v.object({
          entry: v.string(),
          baseDir: v.string(),
          proxyMode: v.boolean(),
          proxyPort: v.optional(v.number()),
          buildId: v.string(),
          validatedAt: v.number(),
        })),
      }),
      v.object({
        status: v.literal("ready"),
        entry: v.string(),                     // e.g. "dist/index.html"
        baseDir: v.string(),                   // e.g. "dist"
        proxyMode: v.boolean(),                // true for backend/fullstack/next
        proxyPort: v.optional(v.number()),     // populated when proxyMode is true
        buildId: v.string(),
        validatedAt: v.number(),
      }),
      v.object({
        status: v.literal("failed"),
        error: v.object({
          reason: v.union(
            v.literal("missing-entry"),
            v.literal("protected-file-modified"),
            v.literal("dependency-install-failed"),
            v.literal("build-error"),
            v.literal("no-output"),
            v.literal("invalid-config"),
            v.literal("browser-runtime-error"),
            v.literal("browser-resource-error"),
            v.literal("browser-route-error"),
            v.literal("browser-link-error"),
            v.literal("browser-content-error"),
            v.literal("browser-intent-mismatch"),
            v.literal("browser-seo-error"),
            v.literal("browser-structure-error"),
            v.literal("browser-a11y-error"),
            v.literal("browser-jsonld-error"),
            v.literal("browser-contrast-error"),
            v.literal("browser-layout-quality-error"),
            v.literal("browser-smoke-failed"),
            v.literal("browser-navigation-failed"),
            v.literal("render-error"),
            v.literal("empty-body"),
            v.literal("unknown"),
          ),
          missing: v.optional(v.array(v.string())),
          protectedModified: v.optional(v.array(v.string())),
          buildLog: v.optional(v.string()),    // tail of build stderr — hard-capped at 4000 chars in mutation
          hint: v.string(),                    // human-readable next step
        }),
        buildId: v.string(),
        validatedAt: v.number(),
        lastReady: v.optional(v.object({
          entry: v.string(),
          baseDir: v.string(),
          proxyMode: v.boolean(),
          proxyPort: v.optional(v.number()),
          buildId: v.string(),
          validatedAt: v.number(),
        })),
      }),
      v.object({
        status: v.literal("canceled"),
        reason: v.union(v.literal("user-cancelled"), v.literal("system-cancelled")),
        buildId: v.string(),
        validatedAt: v.number(),
        lastReady: v.optional(v.object({
          entry: v.string(),
          baseDir: v.string(),
          proxyMode: v.boolean(),
          proxyPort: v.optional(v.number()),
          buildId: v.string(),
          validatedAt: v.number(),
        })),
      }),
    )),
    // Durable iframe target. `previewState` is the current build verdict;
    // `activePreview` is the last validated preview the UI should keep
    // mounted through building/failed states. Proxy ports remain runtime
    // leases; routes must still restart/validate them before trusting.
    activePreview: v.optional(v.object({
      source: v.union(
        v.literal("baseline"),
        v.literal("last-green"),
        v.literal("current"),
      ),
      entry: v.string(),
      baseDir: v.string(),
      proxyMode: v.boolean(),
      proxyPort: v.optional(v.number()),
      buildId: v.string(),
      validatedAt: v.number(),
      updatedAt: v.number(),
      lastHealthyAt: v.optional(v.number()),
    })),
    firstReadyAt: v.optional(v.number()),  // Set once on first previewState → "ready" (referral hosting trigger)
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_projectId", ["projectId"])
    .index("by_uuid", ["uuid"])
    .index("by_userId", ["userId"])
    .index("by_userId_status", ["userId", "status"])
    .index("by_sessionId", ["sessionId"])
    .index("by_status", ["status"])
    .index("by_visibility_updatedAt", ["visibility", "updatedAt"]),

  // ─── Project Chats (Multi-Chat per Project) ───────────────────────────
  // Each chat is a conversation thread within a project, linked to a git branch.
  // Enables the project → chats tree structure visible on /projects page.
  projectChats: defineTable({
    projectId: v.string(),       // Parent project UUID
    chatId: v.string(),          // Unique chat identifier (UUID)
    sessionId: v.string(),       // WebSocket session ID
    title: v.string(),           // Auto-generated or user-named chat title
    gitBranch: v.string(),       // e.g., "main" or "chat/e5f6g7h8"
    model: v.optional(v.string()),
    messageCount: v.number(),
    status: v.union(v.literal("active"), v.literal("archived")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_projectId", ["projectId"])
    .index("by_chatId", ["chatId"])
    .index("by_sessionId", ["sessionId"])
    .index("by_projectId_updatedAt", ["projectId", "updatedAt"]),


  // ─── Prompts (User Prompt Library) ─────────────────────────────────────
  // Reusable prompts users craft for producing websites via the editor.
  // Tagged for categorisation, searchable, and optionally shared publicly.
  prompts: defineTable({
    userId: v.string(),
    title: v.string(),
    content: v.string(),          // The prompt text (markdown)
    description: v.optional(v.string()),
    tags: v.array(v.string()),    // User-defined category tags
    visibility: v.union(v.literal("private"), v.literal("public")),
    usageCount: v.number(),       // How many times this prompt was used
    editCount: v.optional(v.number()), // Times users opened inline edit on this prompt
    isFavorited: v.boolean(),     // Quick-access flag
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_updatedAt", ["userId", "updatedAt"])
    .index("by_visibility", ["visibility", "updatedAt"])
    .index("by_userId_title", ["userId", "title"])
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["userId"],
    }),

  // Aggregated stats for the community (system) prompt library: total count
  // and per-tag counts. One row per `kind`. Recomputed by an action because
  // the prompts table is too large to fully read inside one query budget.
  sharedPromptStats: defineTable({
    kind: v.literal("v1"),
    counts: v.array(v.object({ tag: v.string(), count: v.number() })),
    totalPrompts: v.number(),
    computedAt: v.number(),
  }).index("by_kind", ["kind"]),

  // ─── Prompt tag side index ─────────────────────────────────────────────
  // Convex can't index an array column directly, so a flat `(tag, scope)`
  // side table lets tag-filtered prompt browsing be an indexed lookup
  // instead of paginate-then-filter (which returns empty pages for sparse
  // tags). `scope` is either "system" (the curated catalog) or
  // `user::<externalId>` for per-user libraries — same scope vocabulary the
  // service already uses.
  //
  // Maintenance: prompts.{create,update,remove,seed,seedBulkInsert} write
  // through this table so reads never need to scan the prompts table to
  // resolve tags. The backfill mutation rebuilds it from an existing
  // prompts corpus when the schema is first deployed.
  promptTags: defineTable({
    tag: v.string(),
    scope: v.string(),
    promptId: v.id("prompts"),
    createdAt: v.number(),
  })
    .index("by_tag_scope_createdAt", ["tag", "scope", "createdAt"])
    .index("by_promptId", ["promptId"]),

  // ─── Credits ──────────────────────────────────────────────────────────
  userCredits: defineTable({
    userId: v.string(),
    planId: v.string(),
    // Plan-period metered credits. Reset to plan defaults each period and on
    // plan change.
    creditsRemaining: v.number(),
    // Purchased (top-up packs) and earned (referral) credits. NEVER reset —
    // resetPeriod/upgradePlan used to SET creditsRemaining, destroying a $25
    // pack bought two days before renewal (launch T0.3). Debits drain the
    // plan pool first, then this one. Readers report the sum.
    purchasedCredits: v.optional(v.number()),
    // Highest plan grant already credited in the current period. A mid-period
    // plan change adds only the grant above this, so switching down and back
    // up cannot refill the balance. Reset with the period.
    periodGrantCredits: v.optional(v.number()),
    // DEPRECATED (one currency, audit §4): the per-plan turn pools and the
    // signed-in first-build grace are gone; credits are the only balance.
    // Optional so rows written before the change still validate until
    // credits.migrateToCreditsOnly strips them. Never read or written.
    anyBuildsRemaining: v.optional(v.number()),
    cheapBuildsRemaining: v.optional(v.number()),
    firstBuildCompletedAt: v.optional(v.number()),
    periodStart: v.number(),
    periodEnd: v.number(),
    updatedAt: v.number(),
    // Dunning state (Q-9): tracks payment failure recovery. Stripe retries
    // automatically; this field lets the UI show a warning banner and block
    // new builds during the grace period.
    billingStatus: v.optional(v.union(
      v.literal("active"),
      v.literal("past_due"),
      v.literal("paused"),
    )),
    billingStatusUpdatedAt: v.optional(v.number()),
    // Billing cycle captured at upgrade. Annual plans earn +annualBonusPct
    // (from pricingConfig) more credits than monthly on each reset.
    billingCycle: v.optional(v.union(
      v.literal("monthly"),
      v.literal("annual"),
    )),
    // In-flight build reservations (launch T1.8). Taken by reserveBuild in
    // the same transaction that evaluates the allowance, released at build
    // settlement; entries older than the TTL are treated as orphaned.
    activeBuilds: v.optional(v.array(v.object({
      sessionId: v.string(),
      at: v.number(),
      // Retail estimate held against the balance while the build runs.
      credits: v.optional(v.number()),
      // DEPRECATED: pool provenance of the reservation; no pool exists now.
      cheap: v.optional(v.boolean()),
    }))),
  }).index("by_userId", ["userId"]),

  // ─── Plans ────────────────────────────────────────────────────────────
  plans: defineTable({
    planId: v.string(),
    name: v.string(),
    priceCents: v.number(),
    // The one grant a plan makes: credits per period. 1 credit = $0.001 retail.
    monthlyCredits: v.number(),
    // DEPRECATED turn pools (one currency, audit §4). Optional so seeded rows
    // still validate until credits.migrateToCreditsOnly strips them.
    anyModelBuilds: v.optional(v.number()),
    cheapBuilds: v.optional(v.number()),
    // ─── Public /pricing display & economics (admin-editable) ────────
    // All optional so existing rows validate; the admin Plans tab populates them.
    // Prices are stored in cents for arithmetic precision.
    priceMonthlyFounderCents: v.optional(v.number()),
    priceMonthlyFullCents: v.optional(v.number()),
    priceAnnualFounderCents: v.optional(v.number()),
    priceAnnualFullCents: v.optional(v.number()),
    // DEPRECATED display quotas: the pricing page derives builds from
    // monthlyCredits and cooldowns no longer exist. Stripped by the migration.
    turnsIncluded: v.optional(v.number()),
    bonusCredits: v.optional(v.number()),
    projectCooldownSeconds: v.optional(v.number()),
    // Active-project cap shown on the card. -1 sentinel = unlimited.
    activeProjectCap: v.optional(v.number()),
    // DEPRECATED: carried per-plan cooldown copy; the card derives its
    // projects tooltip from activeProjectCap. Stripped by the migration.
    projectsTooltip: v.optional(v.string()),
    // Founder-slot mechanics.
    slotCap: v.optional(v.number()),
    slotsFilled: v.optional(v.number()),
    // Marketing / display copy.
    cta: v.optional(v.string()),
    note: v.optional(v.string()),
    highlighted: v.optional(v.boolean()),
    isVisible: v.optional(v.boolean()),
    isTeam: v.optional(v.boolean()),
    sortOrder: v.optional(v.number()),
    features: v.optional(
      v.array(
        v.object({
          label: v.string(),
          wip: v.optional(v.string()),
        }),
      ),
    ),
    updatedAt: v.optional(v.number()),
    updatedBy: v.optional(v.string()),
  }).index("by_planId", ["planId"]),

  // ─── Usage Log ────────────────────────────────────────────────────────
  // Append-only ledger
  usageLog: defineTable({
    userId: v.string(),
    sessionId: v.string(),
    model: v.string(),
    provider: v.string(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    cachedInputTokens: v.optional(v.number()),
    cacheWriteInputTokens: v.optional(v.number()),
    costMicrodollars: v.number(),
    creditsCharged: v.number(),
    // Historical billing corrections preserve the original debit here while
    // setting creditsCharged to zero so net-usage reports stay accurate.
    creditsRefunded: v.optional(v.number()),
    creditsRefundedAt: v.optional(v.number()),
    buildType: v.string(),
    isCheapModel: v.boolean(),
    timestamp: v.number(),
    // Records whether the attempt succeeded, rolled back, aborted, or failed.
    // Optional so legacy rows stay valid; written by the success-gated debit path.
    buildOutcome: v.optional(v.string()),
    // DEPRECATED: plan turn pools were removed (one currency). Kept so
    // historical rows validate; no longer written.
    turnCharged: v.optional(v.boolean()),
    turnPool: v.optional(v.union(
      v.literal("cheap"),
      v.literal("any"),
      v.literal("unlimited"),
      v.literal("grace"),
      v.literal("none"),
    )),
    // Identifies the scaffold/template used for this build (Q-30 dashboard).
    // Optional so legacy and template-less rows remain valid.
    scaffoldId: v.optional(v.string()),
    // QA-tester identity derived from the bypass token's trailing segment.
    // Present only for sessions authenticated via QA_TOKEN; lets us
    // roll up model spend per tester to benchmark per-project cost.
    qaUserId: v.optional(v.string()),
    isQaSession: v.optional(v.boolean()),
    // Structured build receipt fields. Optional for legacy rows.
    startedAt: v.optional(v.number()),
    finishedAt: v.optional(v.number()),
    durationMs: v.optional(v.number()),
    phaseTimings: v.optional(v.array(v.any())),
    review: v.optional(v.any()),
    governor: v.optional(v.any()),
    fileCount: v.optional(v.number()),
    toolCallCount: v.optional(v.number()),
    turnCount: v.optional(v.number()),
    // Codebase Auto routing provenance. Kept separate from model/provider so
    // canary recommendations and policy overrides remain auditable.
    routing: v.optional(v.any()),
  })
    .index("by_userId", ["userId"])
    // Per-account time ranges for the usage dashboard (dailyUsage,
    // monthlyInvoices, getUserStats) instead of every row the user ever wrote.
    .index("by_userId_timestamp", ["userId", "timestamp"])
    .index("by_sessionId", ["sessionId"])
    .index("by_timestamp", ["timestamp"])
    .index("by_scaffoldId", ["scaffoldId"])
    .index("by_qaUserId", ["qaUserId"]),

  // ─── Gallery ──────────────────────────────────────────────────────────
  publishedProjects: defineTable({
    projectId: v.string(),
    userId: v.string(),
    title: v.string(),
    description: v.string(),
    originalPrompt: v.string(),
    tags: v.array(v.string()),
    model: v.optional(v.string()),
    provider: v.optional(v.string()),
    sourceProjectDir: v.string(),
    snapshotDir: v.string(),
    isPublished: v.boolean(),
    publishedAt: v.number(),
    unpublishedAt: v.optional(v.number()),
    viewCount: v.number(),
    forkCount: v.number(),
    // Q-48: Trust badges sourced from publish-time scans
    securityBadge: v.optional(v.string()), // 'verified' | 'warnings' | 'unknown'
    sastClean: v.optional(v.boolean()), // true if Q-22 SAST scan found no critical issues
    scaffoldId: v.optional(v.string()), // e.g. 'scaffold-next', 'scaffold-react'
    publisherVerified: v.optional(v.boolean()), // author passed identity verification
  })
    .index("by_published", ["isPublished", "publishedAt"])
    .index("by_userId", ["userId"])
    .index("by_projectId", ["projectId"]),

  // Cookie-free first-party analytics for published apps. Rows intentionally
  // avoid visitor identifiers; owners get aggregate page/referrer/device rollups.
  publishedAnalyticsEvents: defineTable({
    projectId: v.string(),
    userId: v.string(),
    path: v.string(),
    referrerHost: v.string(),
    deviceType: v.union(
      v.literal("desktop"),
      v.literal("tablet"),
      v.literal("mobile"),
      v.literal("unknown"),
    ),
    browser: v.string(),
    day: v.string(),
    createdAt: v.number(),
  })
    .index("by_project_time", ["projectId", "createdAt"])
    .index("by_project_day", ["projectId", "day"])
    .index("by_user_time", ["userId", "createdAt"]),

  // Consent-gated public website analytics. No cookies, visitor IDs, or
  // fingerprinting values; records only aggregate launch-funnel signals.
  marketingAnalyticsEvents: defineTable({
    eventType: v.union(
      v.literal("page_view"),
      v.literal("cta_click"),
      v.literal("pricing_conversion"),
      v.literal("referral_visit"),
      v.literal("signup_attribution"),
    ),
    path: v.string(),
    referrerHost: v.string(),
    target: v.optional(v.string()),
    ctaId: v.optional(v.string()),
    source: v.optional(v.string()),
    medium: v.optional(v.string()),
    campaign: v.optional(v.string()),
    day: v.string(),
    createdAt: v.number(),
  })
    .index("by_type_time", ["eventType", "createdAt"])
    .index("by_day", ["day"]),

  // ─── Community Build Upvotes ─────────────────────────────────────────
  // Paid members can upvote one published build once. Vote weight is captured
  // at voting time from the member's paid tier: starter=1, builder=2,
  // pro=3, teams=4, founder=5.
  communityUpvotes: defineTable({
    projectId: v.string(),
    publisherUserId: v.string(),
    voterUserId: v.string(),
    voterPlanId: v.string(),
    weight: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_projectId", ["projectId"])
    .index("by_publisher", ["publisherUserId"])
    .index("by_voter", ["voterUserId"])
    .index("by_voter_project", ["voterUserId", "projectId"]),

  // ─── Rate Limits (Q-50) ──────────────────────────────────────────────
  // Token-bucket state, one row per (userId, scope) tuple. Capacity +
  // refill are supplied by the caller; the bucket refills linearly.
  rateLimits: defineTable({
    userId: v.string(),
    scope: v.string(), // "credit_debit" | "publish" | "referral_attribute" | ...
    tokens: v.number(),
    updatedAt: v.number(),
  }).index("by_user_scope", ["userId", "scope"]),

  // Audit trail of denied requests — lets us alarm on sudden spikes.
  rateLimitAudits: defineTable({
    userId: v.string(),
    scope: v.string(),
    deniedAt: v.number(),
    remaining: v.number(),
  })
    .index("by_user_scope", ["userId", "scope"])
    .index("by_user_deniedAt", ["userId", "deniedAt"])
    // Retention cron (rateLimits.pruneAudits) range-deletes by age.
    .index("by_deniedAt", ["deniedAt"]),

  // ─── Model Pricing (WHOLESALE — what we pay providers) ──────────────
  // Retail (what users are charged) lives in modelRetailPricing below.
  modelPricing: defineTable({
    modelId: v.string(),
    provider: v.string(),
    // Base columns are the standard flat rate, the first request-size tier, or
    // (for scheduled DeepSeek pricing) the conservative peak rate. Scheduled
    // discounts and higher request-size bands are retained explicitly below.
    inputCostPerMtok: v.float64(),   // wholesale (provider cost)
    cachedInputCostPerMtok: v.optional(v.float64()),
    outputCostPerMtok: v.float64(),  // wholesale (provider cost)
    pricingMode: v.optional(v.string()),
    offPeakInputCostPerMtok: v.optional(v.float64()),
    offPeakCachedInputCostPerMtok: v.optional(v.float64()),
    offPeakOutputCostPerMtok: v.optional(v.float64()),
    pricingTiers: v.optional(v.array(v.object({
      upToInputTokens: v.number(),
      inputCostPerMtok: v.float64(),
      cachedInputCostPerMtok: v.optional(v.float64()),
      outputCostPerMtok: v.float64(),
    }))),
    pricingSourceUrl: v.optional(v.string()),
    pricingCheckedAt: v.optional(v.number()),
    isCheap: v.boolean(),
    isFree: v.boolean(),
    updatedAt: v.number(),
  }).index("by_modelId", ["modelId"]),

  // ─── Model Retail Pricing (what we charge users) ────────────────────
  // See feature-admin-business-panel.md § Retail Seed.
  // debitCredits reads from this table; modelPricing is the cost basis.
  modelRetailPricing: defineTable({
    modelId: v.string(),                  // FK → modelPricing.modelId
    retailInputPerMtok: v.float64(),
    retailOutputPerMtok: v.float64(),
    markupInputPct: v.float64(),          // derived at upsert time
    markupOutputPct: v.float64(),         // derived at upsert time
    tier: v.string(),                     // "commodity" | "workhorse" | "premium" | "captive"
    effectiveAt: v.number(),
    notes: v.optional(v.string()),
    updatedBy: v.optional(v.string()),    // admin userId who last edited
  })
    .index("by_modelId", ["modelId"])
    .index("by_tier", ["tier"])
    .index("by_effectiveAt", ["effectiveAt"]),

  // ─── Admin Audit Log (append-only) ───────────────────────────────────
  // Every admin mutation writes one row. Never delete — history matters.
  adminAuditLog: defineTable({
    actor: v.string(),                    // admin userId
    actorEmail: v.optional(v.string()),   // denormalized for quick filters
    action: v.string(),                   // "pricing.retail.update" | "user.ban" | etc.
    targetType: v.string(),               // "model" | "user" | "plan" | "config"
    targetId: v.string(),
    before: v.optional(v.any()),
    after: v.optional(v.any()),
    reason: v.string(),                   // admin-supplied free-text
    at: v.number(),
  })
    .index("by_actor", ["actor"])
    .index("by_target", ["targetType", "targetId"])
    .index("by_at", ["at"]),

  // ─── Anonymous Turns ─────────────────────────────────────────────────
  anonymousTurns: defineTable({
    identifier: v.string(),
    turnsUsed: v.number(),
    firstUsed: v.number(),
    lastUsed: v.number(),
    // First-build-free gate. Null until the anon visitor completes a full
    // build end-to-end; once set, further builds / download / deploy
    // require sign-in. See feature-first-build-free in nativeStreamProcessor.
    firstBuildCompletedAt: v.optional(v.number()),
    // Forgiveness counter — failed first builds (crash, timeout, user abort)
    // don't consume the free slot. Capped at 3 so the channel can't be
    // farmed by deliberately aborting.
    failedBuildAttempts: v.optional(v.number()),
    // In-flight build marker. Set by canStartBuild when the anon is let
    // through, cleared by markBuildCompleted / markBuildFailed. Prevents
    // the concurrent-tab race where two parallel build-start requests
    // both see firstBuildCompletedAt === null and are both allowed.
    // Contains the wall-clock ms the build started; canStartBuild refuses
    // if a marker younger than the TTL is present, and treats older
    // markers as orphaned (so a crashed build eventually unblocks).
    buildInProgressAt: v.optional(v.number()),
  }).index("by_identifier", ["identifier"]),

  // ─── OAuth: Clients ──────────────────────────────────────────────────
  oauthClients: defineTable({
    clientId: v.string(),
    redirectUris: v.array(v.string()),
    scopes: v.array(v.string()),
    name: v.string(),
    createdAt: v.number(),
    // Registered through RFC 7591 dynamic registration (an MCP connector),
    // not seeded first-party. Such clients may only use the consent flow.
    dynamic: v.optional(v.boolean()),
  })
    .index("by_clientId", ["clientId"])
    // The hourly sweep of dynamic registrations that never connected.
    .index("by_dynamic_createdAt", ["dynamic", "createdAt"]),

  // ─── OAuth: Authorization Codes ──────────────────────────────────────
  // 60s TTL, single-use
  oauthCodes: defineTable({
    code: v.string(),
    clientId: v.string(),
    userId: v.string(),
    codeChallenge: v.string(),
    redirectUri: v.string(),
    scopes: v.array(v.string()),
    expiresAt: v.number(),
    used: v.boolean(),
    // RFC 8707 resource the user approved (the hosted MCP endpoint), and the
    // spending limit chosen on the consent screen for the resulting grant.
    resource: v.optional(v.string()),
    budgetCredits: v.optional(v.union(v.number(), v.null())),
  })
    .index("by_code", ["code"])
    .index("by_expiresAt", ["expiresAt"]),

  // ─── OAuth: Refresh Tokens ───────────────────────────────────────────
  // 30d TTL, revocable, rotatable
  oauthTokens: defineTable({
    userId: v.string(),
    clientId: v.string(),
    // LEGACY plaintext token. New rows store only refreshTokenHash; rows
    // written before hashing keep this until they expire or are rotated.
    refreshToken: v.optional(v.string()),
    // sha256(refresh token), hex. A database read yields no usable credential.
    refreshTokenHash: v.optional(v.string()),
    scopes: v.array(v.string()),
    expiresAt: v.number(),
    revoked: v.boolean(),
    lastUsedAt: v.optional(v.number()),
    createdAt: v.number(),
    // Connector tokens belong to a grant (an apiKeys row, by prefix) that the
    // owner can revoke; rotation carries it forward.
    grantPrefix: v.optional(v.string()),
    resource: v.optional(v.string()),
    // Set when the token was exchanged for a new one. Presenting it again is
    // refresh-token reuse (RFC 9700 §4.14.2): the grant is revoked.
    rotatedAt: v.optional(v.number()),
  })
    .index("by_refreshToken", ["refreshToken"])
    .index("by_refreshTokenHash", ["refreshTokenHash"])
    .index("by_userId", ["userId"])
    .index("by_expiresAt", ["expiresAt"])
    // Per-client enumeration for /admin/access — reach of an integration, and
    // the bulk revoke when one is compromised.
    .index("by_clientId", ["clientId"])
    // The retention cron sweeps revoked-but-unexpired tokens by age; without
    // this it scans every token ever issued on each run.
    .index("by_revoked_createdAt", ["revoked", "createdAt"]),

  // ─── OAuth: Device Authorization Grant (RFC 8628) ────────────────────
  // Headless agent CLIs (Claude Code/OpenCode/Codex) can't run a browser
  // redirect, so they poll here while the user approves `userCode` on a
  // second device. Short-lived (default 15m); cleaned up by the same cron.
  oauthDeviceCodes: defineTable({
    deviceCode: v.string(),   // opaque secret the device polls with
    userCode: v.string(),     // short human-typed code (e.g. WDJB-MJHT)
    clientId: v.string(),
    scopes: v.array(v.string()),
    status: v.union(
      v.literal("pending"),
      v.literal("approved"),
      v.literal("denied"),
    ),
    userId: v.optional(v.string()), // external id, set on approval
    expiresAt: v.number(),
    interval: v.number(),            // min seconds between polls
    lastPolledAt: v.optional(v.number()),
    used: v.boolean(),               // true once exchanged for tokens
  })
    .index("by_deviceCode", ["deviceCode"])
    .index("by_userCode", ["userCode"])
    .index("by_expiresAt", ["expiresAt"]),

  // ─── Referral / Affiliate Program ───────────────────────────────────
  // One active code per user. Users can regenerate; old codes deactivate
  // but still resolve for in-flight attribution.
  referralCodes: defineTable({
    userId: v.id("users"),
    code: v.string(),
    isActive: v.boolean(),
    source: v.union(v.literal("system"), v.literal("custom")),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_userId_active", ["userId", "isActive"]),

  // Append-only funnel event log: click → signup → conversion → hosting
  referralEvents: defineTable({
    code: v.string(),
    referrerId: v.id("users"),
    refereeId: v.optional(v.id("users")),
    anonId: v.optional(v.string()),
    eventType: v.union(
      v.literal("click"),
      v.literal("signup"),
      v.literal("conversion"),
      v.literal("hosting"),
    ),
    timestamp: v.number(),
    metadata: v.optional(v.any()),
  })
    .index("by_referrer_type", ["referrerId", "eventType"])
    .index("by_code_type", ["code", "eventType"])
    .index("by_referee", ["refereeId"])
    .index("by_anonId", ["anonId"])
    .index("by_timestamp", ["timestamp"]),

  // Append-only ledger of credits granted to referrers
  referralRewards: defineTable({
    referrerId: v.id("users"),
    sourceEventId: v.optional(v.id("referralEvents")),
    rewardType: v.union(
      v.literal("conversion"),
      v.literal("hosting"),
      v.literal("tier_bonus"),
      v.literal("conversion_reversal"),
    ),
    tier: v.optional(v.number()),
    creditsGranted: v.number(),
    planIdAtTime: v.optional(v.string()),
    idempotencyKey: v.string(),
    deferredUntil: v.optional(v.number()),  // Net 30: reward vests after this timestamp
    paidOut: v.optional(v.boolean()),       // true once the cron credited the referrer
    // When the credit actually landed. Legacy rows can be paidOut without it:
    // the payout used to look up the wrong id and silently credit nobody.
    creditAppliedAt: v.optional(v.number()),
    grantedAt: v.number(),
  })
    .index("by_referrer", ["referrerId"])
    .index("by_sourceEvent", ["sourceEventId"])
    .index("by_idempotencyKey", ["idempotencyKey"])
    .index("by_deferredUntil", ["deferredUntil"])
    .index("by_paidOut_deferredUntil", ["paidOut", "deferredUntil"]),

  // Singleton config row — tunable thresholds without a deploy
  referralConfig: defineTable({
    singleton: v.literal("main"),
    conversionReward: v.number(),
    hostingReward: v.number(),
    planMultipliers: v.optional(v.any()),
    tiers: v.array(v.object({
      threshold: v.number(),
      bonusCredits: v.number(),
      label: v.string(),
    })),
    attributionWindowDays: v.number(),
    dailyRewardCapPerReferrer: v.number(),
  })
    .index("by_singleton", ["singleton"]),

  // Fraud flags — populated by the hourly sweep, drained by human review
  fraudFlags: defineTable({
    userId: v.id("users"),
    reason: v.union(
      v.literal("self-referral"),
      v.literal("anon-cluster-velocity"),
      v.literal("reward-velocity"),
      v.literal("email-domain-match"),
      v.literal("rapid-upgrade-downgrade"),
    ),
    status: v.union(v.literal("pending"), v.literal("approved"), v.literal("rejected")),
    details: v.optional(v.any()),
    flaggedAt: v.number(),
    reviewedAt: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_status", ["status"]),

  // ─── One-Click Deploy (Q-8) ─────────────────────────────────────────
  // OAuth connections per user per provider. accessToken is stored as
  // opaque ciphertext produced by backend/lib/tokenCrypto — the schema
  // validator stays simple so Convex never needs the encryption key.
  deployConnections: defineTable({
    userId: v.string(),
    provider: v.union(
      v.literal("vercel"),
      v.literal("netlify"),
      v.literal("digitalocean"),
      v.literal("github-pages"),
    ),
    accessToken: v.string(),
    refreshToken: v.optional(v.string()),
    teamId: v.optional(v.string()),
    connectedAt: v.number(),
    expiresAt: v.optional(v.number()),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_provider", ["userId", "provider"]),

  // Per-project deployment history. One row per deploy attempt.
  deployments: defineTable({
    projectId: v.string(),
    userId: v.string(),
    provider: v.union(
      v.literal("vercel"),
      v.literal("netlify"),
      v.literal("codebase"),
      v.literal("digitalocean"),
      v.literal("github-pages"),
    ),
    status: v.union(
      v.literal("pending"),
      v.literal("building"),
      v.literal("ready"),
      v.literal("error"),
    ),
    deployId: v.string(),
    url: v.optional(v.string()),
    error: v.optional(v.string()),
    createdAt: v.number(),
    completedAt: v.optional(v.number()),
    // Provider-scoped site identity (e.g. Netlify site id). Persisted so
    // subsequent deploys for the same project reuse the site instead of
    // creating a new one and fragmenting the user-visible URL.
    providerSiteId: v.optional(v.string()),
    // Codebase hosting: the immutable artifact this deploy uploaded (or, for
    // a rollback, re-pointed the site at) and its size.
    cdnPrefix: v.optional(v.string()),
    fileCount: v.optional(v.number()),
    totalBytes: v.optional(v.number()),
    // Set on a rollback row: the earlier deploy whose artifact it restored.
    rolledBackFrom: v.optional(v.string()),
    // Machine-readable failure code (BUILD_FAILED, interrupted, ...) next to
    // the readable `error`, and a JSON detail blob for the final result: the
    // Base listing on success, the build log tail or failed checks on error.
    errorCode: v.optional(v.string()),
    detail: v.optional(v.string()),
  })
    .index("by_projectId", ["projectId"])
    .index("by_userId", ["userId"])
    .index("by_deployId", ["deployId"])
    .index("by_projectId_createdAt", ["projectId", "createdAt"])
    // Global recency for /admin/delivery — failed deploys across all projects.
    .index("by_createdAt", ["createdAt"]),

  // ─── Production Domains (Q-20) ──────────────────────────────────────────
  // Maps hostnames to published projects. Auto-subdomains are created on
  // first publish; vanity slugs and custom CNAMEs are user-configured.
  // Cloudflare manages DNS + TLS for all domain types.
  projectDomains: defineTable({
    projectId: v.string(),
    userId: v.string(),
    hostname: v.string(),
    type: v.union(
      v.literal("auto"),       // {uuid}.codebase.app — created on publish
      v.literal("slug"),       // {slug}.codebase.app — vanity name
      v.literal("cname"),      // user's own domain
    ),
    deployTarget: v.union(
      v.literal("codebase"),   // our CDN (Backblaze B2 + Cloudflare)
      v.literal("vercel"),
      v.literal("netlify"),
    ),
    deployTargetUrl: v.optional(v.string()),
    cdnPrefix: v.optional(v.string()),
    cloudflareDnsRecordId: v.optional(v.string()),
    cloudflareCustomHostnameId: v.optional(v.string()),
    cnameTarget: v.optional(v.string()),
    cnameStatus: v.optional(v.union(
      v.literal("pending"),
      v.literal("verified"),
      v.literal("failed"),
    )),
    verifiedAt: v.optional(v.number()),
    tlsStatus: v.optional(v.union(
      v.literal("pending"),
      v.literal("provisioned"),
      v.literal("expired"),
      v.literal("failed"),
    )),
    // Set by an admin takedown (admin/moderation.ts), cleared on restore.
    // The wildcard edge answers 410 for a suspended hostname.
    suspendedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_hostname", ["hostname"])
    .index("by_projectId", ["projectId"])
    .index("by_userId", ["userId"])
    .index("by_cnameStatus", ["cnameStatus"]),

  // ─── Credential Vault (Q-24b) ─────────────────────────────────────────
  // Per-user encrypted credentials for integrations (Stripe keys, Neon
  // connection strings, OAuth tokens). Encrypted via secretsCipher
  // (AES-256-GCM) — Convex stores opaque ciphertext, only the backend
  // holding WORKSPACE_SECRETS_KEY can decrypt.
  credentialVault: defineTable({
    userId: v.string(),
    integrationSlug: v.string(),
    credentialType: v.union(
      v.literal("api_key"),
      v.literal("oauth_token"),
      v.literal("connection_string"),
      v.literal("keypair"),
    ),
    // Encrypted payload (AES-256-GCM components from secretsCipher)
    ciphertext: v.string(),
    iv: v.string(),
    authTag: v.string(),
    keyVersion: v.number(),
    // Plaintext metadata (safe to query/display)
    label: v.string(),
    scope: v.union(v.literal("user"), v.literal("project")),
    projectIds: v.array(v.string()),
    expiresAt: v.optional(v.number()),
    lastRotatedAt: v.number(),
    lastAccessedAt: v.number(),
    accessCount: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_userId_integrationSlug", ["userId", "integrationSlug"])
    // Global recency for /admin/secrets — metadata-only operator view.
    .index("by_updatedAt", ["updatedAt"]),

  // Append-only audit trail for credential operations
  credentialAuditLog: defineTable({
    userId: v.string(),
    credentialId: v.id("credentialVault"),
    action: v.union(
      v.literal("created"),
      v.literal("accessed"),
      v.literal("rotated"),
      v.literal("revoked"),
      v.literal("deleted"),
      v.literal("scope_changed"),
    ),
    metadata: v.optional(v.object({
      projectId: v.optional(v.string()),
      reason: v.optional(v.string()),
    })),
    timestamp: v.number(),
  })
    .index("by_credentialId", ["credentialId"])
    .index("by_userId", ["userId"])
    .index("by_timestamp", ["timestamp"]),

  // ═══════════════════════════════════════════════════════════════════════
  // MATRIX CHAT — User identity mapping, room index, membership tracking
  // ═══════════════════════════════════════════════════════════════════════

  // One row per build/inference debit the backend keyed (credits.debitCredits
  // debitKey). The Convex client retries mutations on timeouts, so without it
  // a retry of a committed debit charged the user — and the API key — twice.
  // Pruned after DEBIT_RECEIPT_RETENTION_MS by a cron.
  creditDebits: defineTable({
    debitKey: v.string(),
    userId: v.string(),
    result: v.any(),
    createdAt: v.number(),
  })
    .index("by_debitKey", ["debitKey"])
    .index("by_createdAt", ["createdAt"]),

  apiKeys: defineTable({
    userId: v.string(),
    keyHash: v.string(),
    prefix: v.string(),
    name: v.string(),
    scopes: v.array(v.string()),
    environment: v.union(v.literal("live"), v.literal("test")),
    lastUsedAt: v.optional(v.union(v.number(), v.null())),
    expiresAt: v.optional(v.union(v.number(), v.null())),
    revokedAt: v.optional(v.union(v.number(), v.null())),
    createdAt: v.number(),
    // Owner-set lifetime spending limit for whatever agent holds this key,
    // in credits. null/absent = no limit beyond the account balance. Raising
    // it is how the owner lets the agent keep going; nothing resets it.
    budgetCredits: v.optional(v.union(v.number(), v.null())),
    // Credits actually debited for builds this key started (credits
    // .debitCredits attributes them in the same transaction as the charge).
    creditsSpent: v.optional(v.number()),
    buildCount: v.optional(v.number()),
    lastBuildAt: v.optional(v.number()),
    // Set when this row is an OAuth connector grant rather than a key the
    // owner created: no secret was ever shown, and its access tokens name it.
    oauthClientId: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_prefix", ["prefix"])
    .index("by_hash", ["keyHash"])
    // Global recency for /admin/access — incident response needs to enumerate
    // keys platform-wide, not per-owner.
    .index("by_createdAt", ["createdAt"])
    // Whether a connector client ever got a grant (abandoned-registration sweep).
    .index("by_oauthClientId", ["oauthClientId"]),

  // ─── Q-55 Multiplayer Presence ──────────────────────────────────────

  /** Share tokens for workspace session sharing (HMAC-SHA256, never raw). */
  shareTokens: defineTable({
    tokenHash: v.string(),
    workspaceId: v.string(),
    sessionId: v.string(),
    createdBy: v.string(),
    role: v.union(v.literal("editor"), v.literal("suggest"), v.literal("viewer")),
    expiresAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    label: v.optional(v.string()),
  })
    .index("by_tokenHash", ["tokenHash"])
    .index("by_workspace", ["workspaceId"]),

  /** Workspace collaborators — who has access and in what role. */
  collaborators: defineTable({
    workspaceId: v.string(),
    userId: v.string(),
    displayName: v.string(),
    role: v.union(v.literal("owner"), v.literal("editor"), v.literal("suggest"), v.literal("viewer")),
    joinedVia: v.union(v.literal("token"), v.literal("direct"), v.literal("workspace")),
    joinedAt: v.number(),
    lastSeenAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_user", ["userId"])
    .index("by_workspace_user", ["workspaceId", "userId"]),

  /** Session activity log — persistent timeline of who did what. */
  sessionActivity: defineTable({
    sessionId: v.string(),
    userId: v.string(),
    displayName: v.string(),
    action: v.string(),
    detail: v.optional(v.string()),
    timestamp: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_session_time", ["sessionId", "timestamp"]),

  /** Human-to-human peer chat messages within a session. */
  peerMessages: defineTable({
    sessionId: v.string(),
    userId: v.string(),
    displayName: v.string(),
    avatarColor: v.string(),
    content: v.string(),
    timestamp: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_session_time", ["sessionId", "timestamp"]),

  // ─── Q-55 Visual Edit: Annotations & Tasks ─────────────────────────

  /** Pinned annotations on the preview — click-to-comment markers. */
  annotations: defineTable({
    sessionId: v.string(),
    projectId: v.optional(v.string()),
    createdBy: v.string(),
    displayName: v.string(),
    avatarColor: v.string(),
    /** Percentage-based coordinates on the preview viewport. */
    x: v.number(),
    y: v.number(),
    /** Which page/route the annotation is on (URL path or 'preview'). */
    page: v.string(),
    content: v.string(),
    status: v.union(v.literal("open"), v.literal("resolved")),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.string()),
  })
    .index("by_session", ["sessionId"])
    .index("by_session_status", ["sessionId", "status"]),

  /** Replies within an annotation thread. */
  annotationReplies: defineTable({
    annotationId: v.id("annotations"),
    userId: v.string(),
    displayName: v.string(),
    avatarColor: v.string(),
    content: v.string(),
    createdAt: v.number(),
  })
    .index("by_annotation", ["annotationId"]),

  /** Workspace task board — persistent tasks with kanban-style status. */
  workspaceTasks: defineTable({
    sessionId: v.string(),
    projectId: v.optional(v.string()),
    createdBy: v.string(),
    displayName: v.string(),
    title: v.string(),
    description: v.optional(v.string()),
    status: v.union(v.literal("todo"), v.literal("doing"), v.literal("done"), v.literal("discarded")),
    assignee: v.optional(v.string()),
    assigneeDisplayName: v.optional(v.string()),
    /** Link to an annotation that spawned this task (optional). */
    annotationId: v.optional(v.id("annotations")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_session_status", ["sessionId", "status"]),

  // ═══════════════════════════════════════════════════════════════════════
  // ADMIN OPERATIONS (feature-admin-business-panel.md)
  // Tables backing the Users / Abuse / Levers / Audit sections of /admin.
  // ═══════════════════════════════════════════════════════════════════════

  // ─── Per-user rate state ─────────────────────────────────────────────
  // Active-project counts, suspension/ban markers, last build stamp.
  // One row per user; upserted lazily the first time a lever evaluates.
  userRateState: defineTable({
    userId: v.string(),
    lastBuildAt: v.optional(v.number()),
    activeProjectCount: v.optional(v.number()),
    // DEPRECATED: per-plan cooldowns were removed; cleared by the migration.
    currentCooldownEndsAt: v.optional(v.number()),
    suspendedUntil: v.optional(v.number()),
    suspendReason: v.optional(v.string()),
    bannedAt: v.optional(v.number()),
    banReason: v.optional(v.string()),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_userId", ["userId"])
    .index("by_suspendedUntil", ["suspendedUntil"]),

  // ─── Per-plan model allowlist ────────────────────────────────────────
  // Row present ⇒ explicit allow/deny. Absent ⇒ resolver falls back to
  // platformLevers.defaultModelAccessAllowed for that plan.
  planModelAccess: defineTable({
    planId: v.string(),
    modelId: v.string(),
    allowed: v.boolean(),
    reason: v.optional(v.string()),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  })
    .index("by_plan", ["planId"])
    .index("by_plan_model", ["planId", "modelId"]),

  // ─── Global cost-control levers (singleton) ──────────────────────────
  // One row with key="main". Circuit breakers per model live in their own
  // map keyed by modelId. Every lever is optional so partial patches from
  // the admin UI don't need to specify unchanged fields.
  platformLevers: defineTable({
    key: v.literal("main"),
    // DEPRECATED: per-plan build cooldowns were removed (one currency; the
    // concurrent-build cap keeps the queue fair). Stripped by the migration.
    cooldownSecondsByPlan: v.optional(v.any()),
    // Per-plan concurrent-project cap. -1 = unlimited.
    activeProjectCapByPlan: v.optional(v.any()),      // { free: 1, starter: 5, ... }
    // Per-plan per-model daily build cap. Null means no cap.
    perModelDailyCapByPlan: v.optional(v.any()),      // { free: { "claude-opus-4-6": 2 } }
    // Circuit breakers keyed by modelId. "open" blocks traffic; "half"
    // lets a single request through (probe); "closed" is normal.
    circuitBreakerByModel: v.optional(v.any()),       // { "modelId": { state: "open", since: 17…, reason: "provider 5xx" } }
    // Default when a (plan, model) row is absent from planModelAccess.
    defaultModelAccessAllowed: v.optional(v.boolean()),
    // Auto-abuse sweep toggles.
    abuseRules: v.optional(v.any()),                  // { marginBleed: true, cooldownBust: true, ... }
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  })
    .index("by_key", ["key"]),

  // ─── Abuse flags (auto-generated + human-reviewed) ───────────────────
  // Populated by admin.abuse.sweep; drained via the /admin/abuse queue.
  // `source` identifies the rule; reserve "manual" for admin-created.
  abuseFlags: defineTable({
    userId: v.string(),
    source: v.string(),            // "margin-bleed" | "cooldown-bust" | "rapid-create" | "manual" | …
    severity: v.string(),          // "info" | "warn" | "critical"
    summary: v.string(),           // one-line for the queue
    evidence: v.optional(v.any()), // rule-specific details
    status: v.string(),            // "open" | "acknowledged" | "actioned" | "dismissed"
    createdAt: v.number(),
    reviewedAt: v.optional(v.number()),
    reviewedBy: v.optional(v.string()),
    reviewNote: v.optional(v.string()),
  })
    .index("by_user", ["userId"])
    .index("by_status_createdAt", ["status", "createdAt"])
    .index("by_source_createdAt", ["source", "createdAt"]),

  // ─── Audit sinks (GELF / Zabbix / MQTT fan-out targets) ──────────────
  // Every adminAuditLog insert schedules a forwarder action that POSTs the
  // event to each enabled sink. Per-sink secrets are stored inline — the
  // admin UI masks them and only founders may edit. Sinks with HTTP auth
  // use `authHeader` (e.g. "Bearer xyz" or "Basic base64(user:pass)").
  auditSinks: defineTable({
    name: v.string(),              // operator-supplied label
    type: v.string(),              // "gelf" | "zabbix" | "mqtt" | "webhook"
    endpoint: v.string(),          // URL the forwarder POSTs to
    enabled: v.boolean(),
    // GELF: host/short_message mapping is fixed.
    gelfHost: v.optional(v.string()),
    // Zabbix: trapper requires these. Endpoint is the frontend HTTP JSON API.
    zabbixHost: v.optional(v.string()),
    zabbixKey: v.optional(v.string()),
    zabbixAuthToken: v.optional(v.string()),
    // MQTT: endpoint is an HTTP-bridge URL (EMQX, HiveMQ, etc.) that accepts
    // {topic,payload} POSTs. Native MQTT TCP belongs to an out-of-Convex worker.
    mqttTopic: v.optional(v.string()),
    mqttAuthHeader: v.optional(v.string()),
    // Generic webhook header (works for GELF HTTP inputs behind a gateway).
    authHeader: v.optional(v.string()),
    // Operator-tunable filter. Actions not listed pass through; list acts
    // as a deny-list when `filterMode="exclude"` and an allow-list when
    // `filterMode="include"`.
    filterMode: v.optional(v.string()),    // "include" | "exclude"
    filterActions: v.optional(v.array(v.string())),
    createdAt: v.number(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  })
    .index("by_enabled", ["enabled"])
    .index("by_type", ["type"]),

  // ─── Audit sink delivery log (per attempt) ───────────────────────────
  // Bounded; the forwarder trims older than 7d by default so the table
  // doesn't grow without bound. Needed so operators can diagnose a sink
  // that silently stopped working.
  auditSinkDeliveries: defineTable({
    sinkId: v.id("auditSinks"),
    auditLogId: v.id("adminAuditLog"),
    status: v.string(),            // "ok" | "failed" | "skipped"
    httpStatus: v.optional(v.number()),
    error: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    attemptedAt: v.number(),
  })
    .index("by_sink_time", ["sinkId", "attemptedAt"])
    .index("by_audit", ["auditLogId"])
    .index("by_attemptedAt", ["attemptedAt"]),

  // ─── Pricing Config (singleton) ──────────────────────────────────────
  // One row keyed "default". Drives promo, annual bonus %, and copy on
  // the public /pricing page. Managed from /admin/pricing.
  pricingConfig: defineTable({
    singleton: v.string(),                // always "default"
    promoCode: v.string(),                // e.g. "based"
    annualBonusPct: v.number(),           // +N% turns/credits on annual
    monthlySavingsLabel: v.string(),      // "Save 25%"
    annualDiscountCopy: v.string(),       // subtitle beside the annual/monthly toggle
    founderBannerTitle: v.string(),
    founderBannerCopy: v.string(),
    heroEyebrow: v.string(),
    heroTitle: v.string(),
    heroSubtitle: v.string(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  }).index("by_singleton", ["singleton"]),

  // ─── Pricing FAQ (ordered) ───────────────────────────────────────────
  pricingFaq: defineTable({
    question: v.string(),
    answer: v.string(),
    sortOrder: v.number(),
    isActive: v.boolean(),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  })
    .index("by_sortOrder", ["sortOrder"])
    .index("by_active_sort", ["isActive", "sortOrder"]),

  // ─── Infra Spend (monthly line items) ────────────────────────────────
  // Manual-entry infra/CapEx records; lifecycle CAC reads the marketing
  // category. The retired infra page was the only writer.
  infraSpend: defineTable({
    vendor: v.string(),                   // "Convex" | "Vercel" | "Cloudflare" | ...
    category: v.string(),                 // "infra" | "capex" | "salary" | "other"
    periodMonth: v.string(),              // "YYYY-MM"
    amountCents: v.number(),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  })
    .index("by_period", ["periodMonth"])
    .index("by_vendor_period", ["vendor", "periodMonth"]),

  // ─── Projection Scenarios ────────────────────────────────────────────
  // Saved "what-if" snapshots from the retired projection page, kept so
  // existing rows still validate. Inputs and outputs are captured verbatim.
  projectionScenarios: defineTable({
    name: v.string(),
    inputs: v.any(),
    outputs: v.any(),
    createdBy: v.string(),
    createdAt: v.number(),
  }).index("by_createdAt", ["createdAt"]),

  // ─── Daily metrics snapshots ─────────────────────────────────────────
  // One row per UTC day, written by the snapshot cron, so the lifecycle
  // dashboard can render true historical trend lines (MRR, ARR, paid users,
  // builds) instead of point-in-time numbers. Cheap to compute (one row a
  // day) and idempotent — the cron upserts by date.
  metricsSnapshots: defineTable({
    date: v.string(),                 // "YYYY-MM-DD" — UTC day
    capturedAt: v.number(),           // wall-clock ms when the row was written
    mrrCents: v.number(),
    arrCents: v.number(),
    usersTotal: v.number(),
    usersPaid: v.number(),
    usersActive30d: v.number(),
    buildsLast24h: v.number(),
    marginPctLast30d: v.number(),     // 0..1
    pastDuePaying: v.number(),
    pausedPaying: v.number(),
  }).index("by_date", ["date"]),

  // ─── Stripe Webhook Idempotency (F09) ────────────────────────────────
  // One row per Stripe event.id, claimed atomically BEFORE any billing
  // mutation runs (stripeWebhookEvents.claim) so concurrent retries of
  // the same event can never both pass the dedup check. `processing`
  // rows are in-flight claims; failed dispatches delete their claim so
  // Stripe's retry reprocesses. Rows without a status predate the claim
  // flow and mean "processed".
  stripeWebhookEvents: defineTable({
    eventId: v.string(),
    eventType: v.string(),
    processedAt: v.number(),
    status: v.optional(
      v.union(v.literal("processing"), v.literal("processed")),
    ),
  })
    .index("by_eventId", ["eventId"])
    // Global recency for /admin/billing webhook health — the failure mode is a
    // row stuck in "processing", which is only visible by scanning recency.
    .index("by_processedAt", ["processedAt"]),

  // Fulfillment commits with the subscription linkage and its credit grant.
  stripeSubscriptionGrants: defineTable({
    subscriptionId: v.string(),
    checkoutSessionId: v.string(),
    userId: v.string(),
    planId: v.string(),
    billingCycle: v.string(),
    provisioned: v.boolean(),
    grantedAt: v.number(),
  }).index("by_subscriptionId", ["subscriptionId"]),

  // One-time top-up grants are idempotent by checkout session as well.
  creditTopups: defineTable({
    userId: v.string(),
    sessionId: v.string(),
    packId: v.string(),
    credits: v.number(),
    grantedAt: v.number(),
    // Set when a charge.refunded webhook reverses this grant — keeps the audit
    // row and makes the reversal idempotent (skip if already refunded).
    refundedAt: v.optional(v.number()),
  }).index("by_sessionId", ["sessionId"])
    .index("by_userId", ["userId"])
    // Global recency for /admin/billing top-up reconciliation.
    .index("by_grantedAt", ["grantedAt"]),

  // ─── Session child tables — replaces inline-array fields ─────────────
  // sessions.buildLogEntries / toolExecutionLog / chatHistory grow per
  // action and were storing inline on the session document. Once a long
  // session crosses Convex's 1 MB doc cap, writes start failing
  // silently. These child tables let the agent loop append unbounded
  // history without the cap risk; readers paginate by sessionId +
  // _creationTime. Inline fields stay populated during the rollout
  // window so existing readers keep working; once every reader merges
  // child rows the inline arrays can be dropped from the session schema.
  sessionBuildLogs: defineTable({
    sessionId: v.string(),
    kind: v.string(),                // 'phase-start' | 'step' | 'error' | 'governor'
    text: v.string(),
    meta: v.optional(v.any()),
    buildIndex: v.optional(v.number()),
    timestamp: v.number(),
  })
    .index("by_sessionId", ["sessionId"]),

  sessionToolExecutions: defineTable({
    sessionId: v.string(),
    toolName: v.string(),
    inputSummary: v.optional(v.string()),
    outputSummary: v.optional(v.string()),
    durationMs: v.optional(v.number()),
    success: v.optional(v.boolean()),
    errorMessage: v.optional(v.string()),
    turnIndex: v.optional(v.number()),
    timestamp: v.number(),
  })
    .index("by_sessionId", ["sessionId"]),

  sessionChatMessages: defineTable({
    sessionId: v.string(),
    role: v.string(),                // 'user' | 'assistant' | 'system' | 'tool'
    content: v.string(),
    meta: v.optional(v.any()),
    timestamp: v.number(),
  })
    .index("by_sessionId", ["sessionId"]),

  // ─── Project secrets (user-supplied app env vars) ────────────────────
  // Distinct from credentialVault which holds platform-side service
  // credentials (OAuth tokens Codebase uses to call services on the
  // user's behalf). projectSecrets are USER-supplied env vars the
  // user's generated app reads at runtime (STRIPE_SECRET_KEY,
  // GITHUB_CLIENT_ID, RESEND_API_KEY, etc.).
  //
  // Encryption layout (web/lib/secrets/crypto.ts):
  //   • MASTER_KEK (env var, never persisted)
  //   • per-project DEK (wrapped by master, stored here)
  //   • per-secret value (encrypted with DEK, stored here)
  //
  // Convex actions never see plaintext — encryption/decryption happens
  // in the backend service layer with SECRETS_MASTER_KEK in scope.
  projectKeys: defineTable({
    projectId: v.string(),         // matches projects.projectId
    userId: v.string(),            // owner — fast ownership check
    wrappedDekCiphertext: v.string(),  // base64 — DEK encrypted with master KEK
    wrappedDekIv: v.string(),          // base64 — 12 bytes
    wrappedDekTag: v.string(),         // base64 — 16 bytes (GCM auth tag)
    kekVersion: v.number(),        // master KEK rotation generation (start at 1)
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_projectId", ["projectId"])
    .index("by_userId", ["userId"]),

  projectSecrets: defineTable({
    projectId: v.string(),
    userId: v.string(),            // owner — fast ownership check
    keyName: v.string(),           // upper-snake-case env var name, e.g. STRIPE_SECRET_KEY
    valueCiphertext: v.string(),   // base64 — value encrypted with this project's DEK
    valueIv: v.string(),           // base64
    valueTag: v.string(),          // base64
    valueFingerprint: v.string(),  // display-only "…abc123" — non-reversible
    hint: v.optional(v.string()),  // human-readable note, e.g. "test key" or "prod"
    scope: v.union(
      v.literal("preview"),        // injected into preview sandbox only
      v.literal("production"),     // exported in deploy artifact only
      v.literal("both"),           // both surfaces
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
    lastUsedAt: v.optional(v.number()),
  })
    .index("by_projectId", ["projectId"])
    .index("by_projectId_keyName", ["projectId", "keyName"])
    .index("by_userId", ["userId"]),

  // Audit trail for every secret write/delete/decrypt-for-build event.
  // Read by the workspace UI ("last set 2 hours ago") and by us if we
  // ever need to investigate suspected key leakage.
  // ─── Platform Settings (singleton) ──────────────────────────────────
  // Global platform config: launch mode (invite-only vs open), invite
  // limits, and other soft-launch controls. One row keyed "main".
  platformSettings: defineTable({
    key: v.literal("main"),
    launchMode: v.string(),           // "invite-only" | "open"
    invitesPerUser: v.number(),       // how many codes each new user gets
    updatedAt: v.number(),
    updatedBy: v.optional(v.string()),
  }).index("by_key", ["key"]),

  // ─── Invite Codes ──────────────────────────────────────────────────
  // Each user gets N codes on first sign-in. Codes are 8-char lowercase
  // alphanumeric, unique. Tracked: who created, who used, when.
  inviteCodes: defineTable({
    code: v.string(),
    createdBy: v.id("users"),
    usedBy: v.optional(v.id("users")),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_createdBy", ["createdBy"])
    .index("by_usedBy", ["usedBy"]),

  projectSecretEvents: defineTable({
    projectId: v.string(),
    userId: v.string(),
    keyName: v.string(),
    action: v.union(
      v.literal("set"),
      v.literal("update"),
      v.literal("delete"),
      v.literal("decrypt_for_build"),
      v.literal("decrypt_for_preview"),
      v.literal("rotate_dek"),
    ),
    source: v.string(),            // "workspace_ui" | "api" | "build_sandbox" | "preview_sandbox" | "rotation_job"
    timestamp: v.number(),
    actorUserId: v.optional(v.string()),  // who triggered it (may differ from project owner for admin actions)
  })
    .index("by_projectId", ["projectId"])
    .index("by_projectId_keyName", ["projectId", "keyName"]),

  // ─── Proof runs (/proof) ──────────────────────────────────────────────
  // One row per release the probe chain reported on: each probe's pass
  // count, shown on the public proof page. Release facts only, no account
  // data. Written by the backend's admin-keyed route (proofRuns.record),
  // read newest-first by the public proofRuns.latest query.
  proofRuns: defineTable({
    releaseSha: v.string(),
    releaseName: v.string(),
    recordedAt: v.number(),
    ok: v.boolean(),
    runs: v.array(
      v.object({
        probe: v.string(),
        passed: v.number(),
        total: v.number(),
        durationMs: v.optional(v.number()),
        notes: v.optional(v.string()),
      }),
    ),
  }).index("by_recordedAt", ["recordedAt"]),
});
