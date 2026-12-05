import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { seedFounder, testAs } from "./auth.helpers";

async function seedSite(t: any, opts: { userId: string; projectId: string; published?: boolean }) {
  return await t.run(async (ctx: any) =>
    ctx.db.insert("publishedProjects", {
      projectId: opts.projectId,
      userId: opts.userId,
      title: `Site ${opts.projectId}`,
      description: "desc",
      originalPrompt: "make a site",
      tags: ["demo"],
      sourceProjectDir: "/src",
      snapshotDir: "/snap",
      isPublished: opts.published ?? true,
      publishedAt: Date.now(),
      viewCount: 10,
      forkCount: 1,
    }),
  );
}

describe("admin.moderation guards", () => {
  it("rejects non-admin callers on reads and writes", async () => {
    const t = testAs("ext-user");
    await t.mutation(api.users.getOrCreate, { externalId: "ext-user", email: "u@test.com" });
    await expect(
      t.query(api.admin.moderation.publishedQueue as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
    await expect(
      t.query(api.admin.moderation.publicPrompts as any, { callerExternalId: "ext-user" }),
    ).rejects.toThrow(/forbidden/);
  });
});

describe("admin.moderation.takedown", () => {
  it("unpublishes and audits with the reason", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedSite(t, { userId: "ext-admin", projectId: "p1" });

    const res = (await t.mutation(api.admin.moderation.takedown as any, {
      callerExternalId: "ext-admin",
      publishedId: id,
      reason: "DMCA notice 2026-07-14",
    })) as any;
    expect(res.changed).toBe(true);

    const { site, audit } = await t.run(async (ctx: any) => ({
      site: await ctx.db.get(id),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));

    expect(site.isPublished).toBe(false);
    expect(site.unpublishedAt).toBeGreaterThan(0);

    const entry = audit.find((a: any) => a.targetType === "publishedProject");
    expect(entry.action).toBe("moderation.site.takedown");
    expect(entry.reason).toBe("DMCA notice 2026-07-14");
    expect(entry.before.isPublished).toBe(true);
  });

  it("suspends the site's domain rows so the edge stops serving it, and restore clears it", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedSite(t, { userId: "ext-admin", projectId: "p-edge" });
    const domainIds = await t.run(async (ctx: any) => {
      const base = { projectId: "p-edge", userId: "ext-admin", deployTarget: "codebase", createdAt: 1, updatedAt: 1 };
      return [
        await ctx.db.insert("projectDomains", { ...base, hostname: "p-edge.codebase.guru", type: "auto", cdnPrefix: "sites/p-edge/d1" }),
        await ctx.db.insert("projectDomains", { ...base, hostname: "shop.example.com", type: "cname" }),
        await ctx.db.insert("projectDomains", { ...base, projectId: "other", hostname: "other.codebase.guru", type: "auto" }),
      ];
    });

    await t.mutation(api.admin.moderation.takedown as any, { callerExternalId: "ext-admin", publishedId: id, reason: "abuse" });
    let rows = await t.run(async (ctx: any) => Promise.all(domainIds.map((d: any) => ctx.db.get(d))));
    expect(rows[0].suspendedAt).toBeGreaterThan(0);
    expect(rows[1].suspendedAt).toBeGreaterThan(0);
    expect(rows[2].suspendedAt).toBeUndefined();
    expect(rows[0].cdnPrefix).toBe("sites/p-edge/d1");

    await t.mutation(api.admin.moderation.restore as any, { callerExternalId: "ext-admin", publishedId: id, reason: "appeal granted" });
    rows = await t.run(async (ctx: any) => Promise.all(domainIds.map((d: any) => ctx.db.get(d))));
    expect(rows[0].suspendedAt).toBeUndefined();
    expect(rows[1].suspendedAt).toBeUndefined();
  });

  it("is idempotent — a second takedown writes no further audit row", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedSite(t, { userId: "ext-admin", projectId: "p2" });
    const args = { callerExternalId: "ext-admin", publishedId: id, reason: "abuse" };

    await t.mutation(api.admin.moderation.takedown as any, args);
    const second = (await t.mutation(api.admin.moderation.takedown as any, args)) as any;
    expect(second.changed).toBe(false);

    const { audit } = await t.run(async (ctx: any) => ({
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));
    expect(audit.filter((a: any) => a.targetType === "publishedProject")).toHaveLength(1);
  });

  it("rejects a blank reason", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedSite(t, { userId: "ext-admin", projectId: "p3" });
    await expect(
      t.mutation(api.admin.moderation.takedown as any, {
        callerExternalId: "ext-admin",
        publishedId: id,
        reason: "\t ",
      }),
    ).rejects.toThrow(/reason required/);
  });

  it("restore re-publishes and audits", async () => {
    const t = await seedFounder("ext-admin");
    const id = await seedSite(t, { userId: "ext-admin", projectId: "p4", published: false });

    await t.mutation(api.admin.moderation.restore as any, {
      callerExternalId: "ext-admin",
      publishedId: id,
      reason: "counter-notice accepted",
    });

    const { site, audit } = await t.run(async (ctx: any) => ({
      site: await ctx.db.get(id),
      audit: await ctx.db.query("adminAuditLog").collect(),
    }));
    expect(site.isPublished).toBe(true);
    expect(audit.find((a: any) => a.targetType === "publishedProject").action).toBe(
      "moderation.site.restore",
    );
  });
});

describe("admin.moderation.publishedQueue", () => {
  it("filters by publish state and resolves the site's hostnames", async () => {
    const t = await seedFounder("ext-admin");
    await seedSite(t, { userId: "ext-admin", projectId: "live-1" });
    await seedSite(t, { userId: "ext-admin", projectId: "down-1", published: false });
    await t.run(async (ctx: any) =>
      ctx.db.insert("projectDomains", {
        projectId: "live-1",
        userId: "ext-admin",
        hostname: "demo.codebase.app",
        type: "auto",
        deployTarget: "codebase",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    const live = (await t.query(api.admin.moderation.publishedQueue as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(live.rows.map((r: any) => r.projectId)).toEqual(["live-1"]);
    expect(live.rows[0].hostnames).toEqual(["demo.codebase.app"]);

    const down = (await t.query(api.admin.moderation.publishedQueue as any, {
      callerExternalId: "ext-admin",
      published: false,
    })) as any;
    expect(down.rows.map((r: any) => r.projectId)).toEqual(["down-1"]);
  });
});

describe("admin.moderation.publicPrompts search", () => {
  it("matches the prompt body, not just the excerpt the list renders", async () => {
    const t = await seedFounder("ext-admin");
    await t.run(async (ctx: any) =>
      // The offending phrase sits well past the 400-char excerpt boundary.
      ctx.db.insert("prompts", {
        userId: "ext-admin",
        title: "Innocuous title",
        content: `${"z".repeat(1200)} buy-cheap-pills ${"z".repeat(200)}`,
        tags: [],
        visibility: "public",
        usageCount: 0,
        isFavorited: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    );

    const hit = (await t.query(api.admin.moderation.publicPrompts as any, {
      callerExternalId: "ext-admin",
      search: "buy-cheap-pills",
    })) as any;
    expect(hit.rows).toHaveLength(1);
    expect(hit.searched).toBe(true);
    // The excerpt stays capped even when the match is outside it.
    expect(hit.rows[0].excerpt.length).toBe(400);
  });

  it("reports an exhaustive search when the table fits inside the bound", async () => {
    const t = await seedFounder("ext-admin");
    const res = (await t.query(api.admin.moderation.publicPrompts as any, {
      callerExternalId: "ext-admin",
      search: "nothing-here",
    })) as any;
    expect(res.rows).toHaveLength(0);
    expect(res.searchScanned).toBeLessThan(res.searchBound);
  });
});

describe("admin.moderation.unshare", () => {
  it("makes the prompt private and drops its system tag-index rows", async () => {
    const t = await seedFounder("ext-admin");
    const promptId = await t.run(async (ctx: any) => {
      const id = await ctx.db.insert("prompts", {
        userId: "ext-admin",
        title: "Spammy prompt",
        content: "x".repeat(1000),
        tags: ["seo"],
        visibility: "public",
        usageCount: 3,
        isFavorited: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      await ctx.db.insert("promptTags", {
        tag: "seo", scope: "system", promptId: id, createdAt: Date.now(),
      });
      await ctx.db.insert("promptTags", {
        tag: "seo", scope: "user::ext-admin", promptId: id, createdAt: Date.now(),
      });
      return id;
    });

    // The excerpt is capped so a large prompt body never lands whole in the panel.
    const listed = (await t.query(api.admin.moderation.publicPrompts as any, {
      callerExternalId: "ext-admin",
    })) as any;
    expect(listed.rows[0].excerpt.length).toBe(400);
    expect(listed.rows[0].contentLength).toBe(1000);

    await t.mutation(api.admin.moderation.unshare as any, {
      callerExternalId: "ext-admin",
      promptId,
      reason: "keyword spam",
    });

    const { prompt, tags } = await t.run(async (ctx: any) => ({
      prompt: await ctx.db.get(promptId),
      tags: await ctx.db.query("promptTags").collect(),
    }));
    expect(prompt.visibility).toBe("private");
    // The public (system-scope) index row goes; the author's own stays.
    expect(tags.map((r: any) => r.scope)).toEqual(["user::ext-admin"]);
  });
});
