/**
 * Convex Plans — Plan definitions and seed data.
 *
 * Replaces: PG plans table.
 */
import { query, internalMutation } from "./_generated/server";
import { v } from "convex/values";

// ─── Seed plan data ─────────────────────────────────────────────────
// One currency (audit §4): a plan is a price and a monthly credit grant.
// 1 credit = $0.001 retail. Build counts are not seeded: /pricing derives
// them from measured Auto builds (app/(app)/pricing/_lib/measuredAuto.ts).
// Mirrors DEFAULT_TIERS in web/app/(app)/pricing/_lib/config.ts.
export const seed = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const plans = [
      {
        planId: "free",
        name: "Free",
        priceCents: 0,
        monthlyCredits: 1000,
        priceMonthlyFounderCents: 0,
        priceMonthlyFullCents: 0,
        priceAnnualFounderCents: 0,
        priceAnnualFullCents: 0,
        activeProjectCap: 1,
        cta: "Start Building",
        note: "Build first, account after. We'll prompt you to sign up once the AI has drafted your build plan.",
        highlighted: false,
        isVisible: true,
        isTeam: false,
        sortOrder: 10,
        features: [
          { label: "1,000 credits a month" },
          { label: "LLM mistakes are on us — fixes are free" },
          { label: "Live preview" },
          { label: "Download source via the CLI" },
        ],
        updatedAt: now,
      },
      {
        planId: "starter",
        name: "Indie",
        priceCents: 1200,
        monthlyCredits: 2000,
        priceMonthlyFounderCents: 1600,
        priceMonthlyFullCents: 2700,
        priceAnnualFounderCents: 1200,
        priceAnnualFullCents: 2000,
        activeProjectCap: -1,
        slotCap: 1337,
        slotsFilled: 0,
        cta: "Subscribe",
        highlighted: false,
        isVisible: true,
        isTeam: false,
        sortOrder: 20,
        features: [
          { label: "2,000 credits a month" },
          { label: "All models available" },
          {
            label: "One-click deploy",
            wip: "Deploy your build to our CDN with a single click. Core deploy pipeline is wired; UI is in active development.",
          },
        ],
        updatedAt: now,
      },
      {
        planId: "builder",
        name: "Builder",
        priceCents: 2500,
        monthlyCredits: 8000,
        priceMonthlyFounderCents: 3300,
        priceMonthlyFullCents: 5300,
        priceAnnualFounderCents: 2500,
        priceAnnualFullCents: 4000,
        activeProjectCap: 25,
        slotCap: 1337,
        slotsFilled: 0,
        cta: "Subscribe",
        highlighted: true,
        isVisible: true,
        isTeam: false,
        sortOrder: 30,
        features: [
          { label: "8,000 credits a month" },
          { label: "All models available" },
          {
            label: "Custom domains",
            wip: "Bring your own domain and deploy builds to it. Cloudflare + CDN infrastructure is live; self-serve UI is in development.",
          },
        ],
        updatedAt: now,
      },
      {
        planId: "pro",
        name: "Pro",
        priceCents: 4900,
        monthlyCredits: 25000,
        priceMonthlyFounderCents: 6500,
        priceMonthlyFullCents: 13200,
        priceAnnualFounderCents: 4900,
        priceAnnualFullCents: 9900,
        activeProjectCap: -1,
        slotCap: 1337,
        slotsFilled: 0,
        cta: "Go Pro",
        highlighted: false,
        isVisible: true,
        isTeam: false,
        sortOrder: 40,
        features: [
          { label: "25,000 credits a month" },
          {
            label: "Custom domains",
            wip: "Bring your own domain. Infrastructure live; self-serve UI in development.",
          },
          {
            label: "Early access to new models",
            wip: "First in line for new provider integrations. We're continuously adding models; formal early-access program is in development.",
          },
        ],
        updatedAt: now,
      },
      {
        planId: "teams",
        name: "Teams",
        // priceCents mirrors the convention used by starter/builder/pro —
        // cheapest per-month rate (annual founder), so billing-path debits
        // stay consistent with the tier shown on /pricing.
        priceCents: 14900,
        monthlyCredits: 125000,
        priceMonthlyFounderCents: 19900,
        priceMonthlyFullCents: 39900,
        priceAnnualFounderCents: 14900,
        priceAnnualFullCents: 29900,
        activeProjectCap: -1,
        slotCap: 337,
        slotsFilled: 0,
        cta: "Subscribe to Teams",
        highlighted: false,
        isVisible: true,
        isTeam: true,
        sortOrder: 50,
        // Feature bullets mirror the hardcoded Teams block on
        // web/app/pricing/page.tsx so the admin and the public page agree.
        features: [
          { label: "Everything in Pro" },
          { label: "125,000 shared credits a month" },
          { label: "Shared team workspace" },
          { label: "Real-time collaboration" },
          { label: "Shared credit pool across seats" },
          {
            label: "Centralized billing",
            wip: "Single invoice for the whole team, managed by the admin. In active development — today, billing works per-account.",
          },
          {
            label: "Admin controls & member management",
            wip: "Invite, remove, and assign roles to team members. RBAC framework is in design; UI is in active development.",
          },
          {
            label: "Audit logs",
            wip: "See who did what and when across the team workspace. Logging infrastructure is partial; admin-facing view is in development.",
          },
          {
            label: "Custom domains",
            wip: "Bring your own domain. Infrastructure live; self-serve UI in development.",
          },
        ],
        updatedAt: now,
      },
    ];

    for (const plan of plans) {
      const existing = await ctx.db
        .query("plans")
        .withIndex("by_planId", (q) => q.eq("planId", plan.planId))
        .unique();

      if (existing) {
        await ctx.db.patch(existing._id, plan);
      } else {
        await ctx.db.insert("plans", plan);
      }
    }

    return { seeded: plans.length };
  },
});

// ─── Seed pricingConfig + pricingFaq defaults ────────────────────────
export const seedPricingDefaults = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();

    // Config singleton ------------------------------------------------
    const existingConfig = await ctx.db
      .query("pricingConfig")
      .withIndex("by_singleton", (q) => q.eq("singleton", "default"))
      .unique();
    const configPayload = {
      singleton: "default",
      promoCode: "based",
      annualBonusPct: 20,
      monthlySavingsLabel: "Save 25%",
      annualDiscountCopy: "Save about 25% + get 20% more credits with annual",
      founderBannerTitle: "Beta pricing",
      founderBannerCopy:
        "Introductory pricing is applied automatically at checkout. No promo code or annual commitment required.",
      heroEyebrow: "Pricing",
      heroTitle: "Pick a tier. Build the thing.",
      heroSubtitle: "Honest, usage-based. Cancel anytime.",
      updatedAt: now,
    };
    if (existingConfig) {
      await ctx.db.patch(existingConfig._id, configPayload);
    } else {
      await ctx.db.insert("pricingConfig", configPayload);
    }

    // FAQ rows — only seed if table is empty, so admin edits aren't
    // clobbered on re-run.
    const existingFaq = await ctx.db.query("pricingFaq").collect();
    if (existingFaq.length === 0) {
      const faqs = [
        {
          question: "How do projects, builds, and credits work?",
          answer:
            "A project is your app. Each request starts a build, and a build is paid for in credits by the model tokens it uses (1 credit = $0.001). Typical build costs are measured on the models page. If final automated QA fails, the build is not charged.",
        },
        {
          question: "Why are open-weight models so much cheaper?",
          answer:
            "Two reasons. First, open-weight models like MiniMax, GLM, Qwen, and DeepSeek cost us roughly 10-20x less wholesale than Claude or GPT, and that gap flows straight through to the credits a build costs — see the live table above. Second, we don't just resell raw models — we augment the harness around each open-weight backbone (smarter context management, task-specific prompting, better tool use, retry logic) to lift accuracy and output quality. On our in-house Auto model we run ongoing reinforcement training to hold a consistent baseline. The result: frontier-comparable builds without the frontier price tag.",
        },
        {
          question: "What is Codebase Auto?",
          answer:
            "Codebase Auto is our in-house default and the cheapest option on the platform — typical build costs are measured on the models page. It smart-routes between the best-fit open-weight backbone for each task, then applies a layer of reinforcement training on our own build data to hit a consistent quality baseline. We own the inference path end-to-end, so there's no wholesale markup and no third-party API fees to pass along. For most build tasks, Auto is the right choice. Escalate to MiniMax, GLM, Claude, or GPT when you need a specialist.",
        },
        {
          question: "Can I use any model on any plan?",
          answer:
            "Any plan can select any model. Larger models use credits faster; a build starts only when your balance covers that model's estimate, so use the table as a comparison rather than a fixed quote.",
        },
        {
          question: "What happens when I run out of credits?",
          answer:
            "Buy a credit pack (purchased credits never expire), upgrade, or wait for the monthly reset. Existing projects remain available.",
        },
        {
          question:
            "What if the AI makes a mistake and I have to ask it to fix the build?",
          answer:
            "If the model produces a broken build on its own — syntax errors, crashed output, a component that doesn't compile — follow-up turns to fix that specific issue are on us. We don't think you should pay for our model's mistakes. (This applies to genuine model errors, not new changes or redesigns you're requesting.)",
        },
        {
          question: "How do payments work?",
          answer:
            "Credit cards via Stripe. Founder pricing is locked in for as long as you stay subscribed.",
        },
        {
          question: "Is my data safe?",
          answer:
            "Your project files stay in your workspace. We process prompts and code to run builds, but do not use them to train models. We collect the account, billing, credit, security, and consented analytics data needed to operate the service.",
        },
        {
          question: "Do I need a promo code for beta pricing?",
          answer:
            "No. The introductory beta price shown on this page is applied automatically in Stripe Checkout. There is no promo field or hidden annual requirement.",
        },
        {
          question: "How do I change an existing paid plan?",
          answer:
            "Use the billing portal from Settings. Checkout prevents creating a second subscription for an account that already has one.",
        },
        {
          question: "Annual vs monthly — what's the difference?",
          answer:
            "Monthly is the default and has no annual commitment. Annual is optional: you pay the full year upfront for a lower effective monthly price and 20% more monthly credits.",
        },
        {
          question: "Why does it say v0.1.0 Beta? What could change?",
          answer:
            "We're in active development and we'd rather be upfront about it than pretend we're a finished product. Pricing tiers, feature lists, and platform behavior can change as we learn what works. If you're on a paid plan and we change something material, we'll honor your current terms for the billing period you've already paid for and give you notice before the next cycle.",
        },
      ];
      for (let i = 0; i < faqs.length; i++) {
        const faq = faqs[i]!;
        await ctx.db.insert("pricingFaq", {
          question: faq.question,
          answer: faq.answer,
          sortOrder: (i + 1) * 10,
          isActive: true,
          updatedAt: now,
        });
      }
    }

    return { config: "ok", faqSeeded: existingFaq.length === 0 };
  },
});

// ─── Get plan by ID ─────────────────────────────────────────────────
export const get = query({
  args: { planId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", args.planId))
      .unique();
  },
});

// ─── Remove a plan by planId ────────────────────────────────────────
export const remove = internalMutation({
  args: { planId: v.string() },
  handler: async (ctx, args) => {
    const plan = await ctx.db
      .query("plans")
      .withIndex("by_planId", (q) => q.eq("planId", args.planId))
      .unique();
    if (plan) await ctx.db.delete(plan._id);
  },
});

// ─── List all plans ─────────────────────────────────────────────────
export const list = query({
  args: {},
  handler: async (ctx) => {
    return await ctx.db.query("plans").collect();
  },
});
