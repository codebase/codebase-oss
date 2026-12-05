import { describe, it, expect } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

describe("projectDomains", () => {
  // ─── registerAuto ──────────────────────────────────────────────────
  it("registerAuto creates an auto-subdomain binding", async () => {
    const t = testAs("user-1");
    const id = await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-1",
      userId: "user-1",
      hostname: "proj-1.codebase.app",
    });
    expect(id).toBeTruthy();

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "proj-1.codebase.app",
    });
    expect(domain?.type).toBe("auto");
    expect(domain?.deployTarget).toBe("codebase");
    expect(domain?.projectId).toBe("proj-1");
  });

  it("registerAuto is idempotent — updates on redeploy", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-2",
      userId: "user-1",
      hostname: "proj-2.codebase.app",
      cdnPrefix: "sites/proj-2/deploy-1",
    });

    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-2",
      userId: "user-1",
      hostname: "proj-2.codebase.app",
      cdnPrefix: "sites/proj-2/deploy-2",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "proj-2.codebase.app",
    });
    expect(domain?.cdnPrefix).toBe("sites/proj-2/deploy-2");
  });

  it("registerAuto refuses a hostname bound to another project", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-owner", userId: "user-1", hostname: "shared.codebase.app", cdnPrefix: "sites/owner/1",
    });
    await expect(t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-attacker", userId: "user-2", hostname: "shared.codebase.app", cdnPrefix: "sites/attacker/1",
    })).rejects.toThrow(/another project/);
    const domain = await t.query(api.projectDomains.getByHostname, { hostname: "shared.codebase.app" });
    expect(domain?.cdnPrefix).toBe("sites/owner/1");
  });

  it("registerCname refuses platform hostnames", async () => {
    const t = testAs("user-1");
    for (const hostname of ["victim.codebase.guru", "codebase.design", "api.codebase.tools", "x.codebase.app"]) {
      await expect(t.mutation(api.projectDomains.registerCname, {
        projectId: "proj-9", userId: "user-1", hostname, deployTarget: "codebase", cnameTarget: "sites.codebase.guru",
      })).rejects.toThrow(/platform/);
    }
  });

  it("registerCname lets a stale pending claim be taken over", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerCname, {
      projectId: "squat", userId: "squatter", hostname: "shop.example.com", deployTarget: "codebase", cnameTarget: "sites.codebase.guru",
    });
    await expect(t.mutation(api.projectDomains.registerCname, {
      projectId: "real", userId: "owner", hostname: "shop.example.com", deployTarget: "codebase", cnameTarget: "sites.codebase.guru",
    })).rejects.toThrow(/already registered/);

    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("projectDomains").withIndex("by_hostname", (q: any) => q.eq("hostname", "shop.example.com")).unique();
      await ctx.db.patch(row._id, { createdAt: Date.now() - 8 * 24 * 60 * 60 * 1000 });
    });
    await t.mutation(api.projectDomains.registerCname, {
      projectId: "real", userId: "owner", hostname: "shop.example.com", deployTarget: "codebase", cnameTarget: "sites.codebase.guru",
    });
    const domain = await t.query(api.projectDomains.getByHostname, { hostname: "shop.example.com" });
    expect(domain?.projectId).toBe("real");
    expect(domain?.userId).toBe("owner");
  });

  it("registerAuto refuses to repoint a suspended site", async () => {
    const t = testAs("user-1");
    await t.mutation(internal.projectDomains.registerAuto, {
      projectId: "proj-s", userId: "user-1", hostname: "proj-s.codebase.guru", cdnPrefix: "sites/proj-s/a",
    });
    await t.run(async (ctx: any) => {
      const row = await ctx.db.query("projectDomains").withIndex("by_hostname", (q: any) => q.eq("hostname", "proj-s.codebase.guru")).unique();
      await ctx.db.patch(row._id, { suspendedAt: Date.now() });
    });
    await expect(t.mutation(internal.projectDomains.registerAuto, {
      projectId: "proj-s", userId: "user-1", hostname: "proj-s.codebase.guru", cdnPrefix: "sites/proj-s/b",
    })).rejects.toThrow(/taken down/);
    const domain = await t.query(internal.projectDomains.getByHostname, { hostname: "proj-s.codebase.guru" });
    expect(domain?.cdnPrefix).toBe("sites/proj-s/a");
  });

  it("unpublishAuto stops serving the auto host but keeps the row and its suspension", async () => {
    const t = testAs("user-1");
    await t.mutation(internal.projectDomains.registerAuto, {
      projectId: "proj-u", userId: "user-1", hostname: "proj-u.codebase.guru", cdnPrefix: "sites/proj-u/a",
    });
    expect(await t.mutation(internal.projectDomains.unpublishAuto, { projectId: "proj-u" })).toEqual({ unpublished: true });
    const domain = await t.query(internal.projectDomains.getByHostname, { hostname: "proj-u.codebase.guru" });
    expect(domain).not.toBeNull();
    expect(domain?.cdnPrefix).toBeUndefined();

    expect(await t.mutation(internal.projectDomains.unpublishAuto, { projectId: "proj-u" })).toEqual({ unpublished: false });
    expect(await t.mutation(internal.projectDomains.unpublishAuto, { projectId: "missing" })).toEqual({ unpublished: false });
  });

  // ─── claimSlug ──────────────────────────────────────────────────────
  it("claimSlug creates a vanity subdomain", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.claimSlug, {
      projectId: "proj-3",
      userId: "user-1",
      slug: "my-cool-app",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "my-cool-app.codebase.app",
    });
    expect(domain?.type).toBe("slug");
    expect(domain?.projectId).toBe("proj-3");
  });

  it("claimSlug rejects duplicate slugs from different projects", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.claimSlug, {
      projectId: "proj-4a",
      userId: "user-1",
      slug: "taken-slug",
    });

    await expect(
      t.mutation(api.projectDomains.claimSlug, {
        projectId: "proj-4b",
        userId: "user-2",
        slug: "taken-slug",
      }),
    ).rejects.toThrow(/already taken/);
  });

  it("claimSlug allows same project to reclaim its own slug", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.claimSlug, {
      projectId: "proj-5",
      userId: "user-1",
      slug: "my-slug",
      cdnPrefix: "v1",
    });

    // Same project reclaiming — should update, not throw
    await t.mutation(api.projectDomains.claimSlug, {
      projectId: "proj-5",
      userId: "user-1",
      slug: "my-slug",
      cdnPrefix: "v2",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "my-slug.codebase.app",
    });
    expect(domain?.cdnPrefix).toBe("v2");
  });

  it("claimSlug refuses reserved and project-id-shaped slugs", async () => {
    const t = testAs("user-1");
    for (const slug of ["www", "api", "sites", "Preview", "deadbeef"]) {
      await expect(t.mutation(internal.projectDomains.claimSlug, {
        projectId: "proj-r", userId: "user-1", slug,
      })).rejects.toThrow(/reserved/);
    }
  });

  it("claimSlug reports whether the claim is new and the DNS record it holds", async () => {
    const t = testAs("user-1");
    const first = await t.mutation(internal.projectDomains.claimSlug, {
      projectId: "proj-c", userId: "user-1", slug: "fresh-slug",
    });
    expect(first).toMatchObject({ created: true });
    expect(first.cloudflareDnsRecordId).toBeUndefined();

    await t.mutation(internal.projectDomains.claimSlug, {
      projectId: "proj-c", userId: "user-1", slug: "fresh-slug", cloudflareDnsRecordId: "rec-1",
    });
    const again = await t.mutation(internal.projectDomains.claimSlug, {
      projectId: "proj-c", userId: "user-1", slug: "fresh-slug",
    });
    expect(again).toMatchObject({ created: false, cloudflareDnsRecordId: "rec-1" });
  });

  it("releaseSlug frees only this project's claim that never got a DNS record", async () => {
    const t = testAs("user-1");
    await t.mutation(internal.projectDomains.claimSlug, { projectId: "proj-a", userId: "user-1", slug: "held" });
    await t.mutation(internal.projectDomains.releaseSlug, { projectId: "proj-b", slug: "held" });
    expect(await t.query(internal.projectDomains.getByHostname, { hostname: "held.codebase.app" })).not.toBeNull();

    await t.mutation(internal.projectDomains.claimSlug, { projectId: "proj-a", userId: "user-1", slug: "wired", cloudflareDnsRecordId: "rec-9" });
    await t.mutation(internal.projectDomains.releaseSlug, { projectId: "proj-a", slug: "wired" });
    expect(await t.query(internal.projectDomains.getByHostname, { hostname: "wired.codebase.app" })).not.toBeNull();

    await t.mutation(internal.projectDomains.releaseSlug, { projectId: "proj-a", slug: "held" });
    expect(await t.query(internal.projectDomains.getByHostname, { hostname: "held.codebase.app" })).toBeNull();
  });

  // ─── registerCname ──────────────────────────────────────────────────
  it("registerCname creates a pending CNAME domain", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerCname, {
      projectId: "proj-6",
      userId: "user-1",
      hostname: "myapp.example.com",
      deployTarget: "codebase",
      cnameTarget: "sites.codebase.app",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "myapp.example.com",
    });
    expect(domain?.type).toBe("cname");
    expect(domain?.cnameStatus).toBe("pending");
    expect(domain?.cnameTarget).toBe("sites.codebase.app");
  });

  it("registerCname rejects duplicate hostnames", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerCname, {
      projectId: "proj-7a",
      userId: "user-1",
      hostname: "dup.example.com",
      deployTarget: "codebase",
      cnameTarget: "sites.codebase.app",
    });

    await expect(
      t.mutation(api.projectDomains.registerCname, {
        projectId: "proj-7b",
        userId: "user-2",
        hostname: "dup.example.com",
        deployTarget: "codebase",
        cnameTarget: "sites.codebase.app",
      }),
    ).rejects.toThrow(/already registered/);
  });

  it("updateCnameStatus stores the Cloudflare custom hostname handle", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerCname, {
      projectId: "proj-7c",
      userId: "user-1",
      hostname: "tls.example.com",
      deployTarget: "codebase",
      cnameTarget: "sites.codebase.app",
    });

    await t.mutation(internal.projectDomains.updateCnameStatus, {
      hostname: "tls.example.com",
      cnameStatus: "verified",
      verifiedAt: 1_787_440_000_000,
      tlsStatus: "pending",
      cloudflareCustomHostnameId: "cf-host-1",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "tls.example.com",
    });
    expect(domain?.cnameStatus).toBe("verified");
    expect(domain?.tlsStatus).toBe("pending");
    expect(domain?.cloudflareCustomHostnameId).toBe("cf-host-1");
  });

  // ─── remove ──────────────────────────────────────────────────────────
  it("remove deletes a domain owned by the user", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-8",
      userId: "user-1",
      hostname: "proj-8.codebase.app",
    });

    await t.mutation(api.projectDomains.remove, {
      hostname: "proj-8.codebase.app",
      userId: "user-1",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "proj-8.codebase.app",
    });
    expect(domain).toBeNull();
  });

  it("remove rejects deletion by non-owner", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-9",
      userId: "user-1",
      hostname: "proj-9.codebase.app",
    });

    await expect(
      t.mutation(api.projectDomains.remove, {
        hostname: "proj-9.codebase.app",
        userId: "user-other",
      }),
    ).rejects.toThrow(/Not your domain/);
  });

  // ─── listByProject ──────────────────────────────────────────────────
  it("listByProject returns all domains for a project", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-10",
      userId: "user-1",
      hostname: "proj-10.codebase.app",
    });
    await t.mutation(api.projectDomains.claimSlug, {
      projectId: "proj-10",
      userId: "user-1",
      slug: "my-app-10",
    });

    const domains = await t.query(api.projectDomains.listByProject, {
      projectId: "proj-10",
    });
    expect(domains).toHaveLength(2);
  });

  // ─── hostname normalization ──────────────────────────────────────────
  it("hostnames are normalized to lowercase", async () => {
    const t = testAs("user-1");
    await t.mutation(api.projectDomains.registerAuto, {
      projectId: "proj-11",
      userId: "user-1",
      hostname: "PROJ-11.Codebase.App",
    });

    const domain = await t.query(api.projectDomains.getByHostname, {
      hostname: "proj-11.codebase.app",
    });
    expect(domain).not.toBeNull();
    expect(domain?.hostname).toBe("proj-11.codebase.app");
  });
});
