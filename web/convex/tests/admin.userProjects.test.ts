import { describe, it, expect } from "vitest";
import { api } from "../_generated/api";
import { testAs } from "./auth.helpers";

async function seedOperator(
  t: ReturnType<typeof testAs>,
  externalId: string,
  role: "founder" | "admin" | "staff" | null,
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("users", {
      externalId,
      email: `${externalId}@test`,
      name: externalId,
      role: role ?? undefined,
      createdAt: now,
      updatedAt: now,
    });
  });
}

async function seedReadyProject(
  t: ReturnType<typeof testAs>,
  userId: string,
  projectId: string,
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("projects", {
      projectId,
      uuid: `uuid-${projectId}`,
      userId,
      sessionId: `s-${userId}`,
      slug: `slug-${projectId}`,
      projectDir: `/tmp/${projectId}`,
      type: "static",
      status: "completed",
      visibility: "private" as const,
      buildCount: 3,
      fileCount: 12,
      createdAt: now - 86_400_000,
      updatedAt: now,
      previewState: {
        status: "ready" as const,
        entry: "dist/index.html",
        baseDir: "dist",
        proxyMode: false,
        buildId: "b-1",
        validatedAt: now,
      },
    });
  });
}

async function seedFailedProject(
  t: ReturnType<typeof testAs>,
  userId: string,
  projectId: string,
) {
  return t.run(async (ctx) => {
    const now = Date.now();
    return ctx.db.insert("projects", {
      projectId,
      uuid: `uuid-${projectId}`,
      userId,
      sessionId: `s-${userId}`,
      slug: `slug-${projectId}`,
      projectDir: `/tmp/${projectId}`,
      type: "static",
      status: "failed",
      visibility: "private" as const,
      buildCount: 2,
      createdAt: now - 86_400_000,
      updatedAt: now,
      previewState: {
        status: "failed" as const,
        error: {
          reason: "build-error" as const,
          hint: "fix the syntax",
          buildLog: "error: …",
        },
        buildId: "b-2",
        validatedAt: now,
      },
    });
  });
}

describe("admin.userProjects.list", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.userProjects.list as any, {
        callerExternalId: "ext-user",
        externalId: "anything",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("totals projects by preview status and surfaces last error", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await seedReadyProject(t, "u-1", "p-ready");
    await seedFailedProject(t, "u-1", "p-failed");

    const r = await t.query(api.admin.userProjects.list as any, {
      callerExternalId: "ext-admin",
      externalId: "u-1",
    }) as any;

    expect(r.totals.projects).toBe(2);
    expect(r.totals.ready).toBe(1);
    expect(r.totals.failing).toBe(1);
    const failed = r.rows.find((row: any) => row.projectId === "p-failed");
    expect(failed.lastError).not.toBeNull();
    expect(failed.lastError.reason).toBe("build-error");
    expect(failed.lastError.hint).toBe("fix the syntax");
  });
});

describe("admin.userProjects.blockers", () => {
  it("rejects non-admin callers", async () => {
    const t = testAs("ext-user");
    await seedOperator(t, "ext-user", null);
    await expect(
      t.query(api.admin.userProjects.blockers as any, {
        callerExternalId: "ext-user",
        externalId: "anything",
      }),
    ).rejects.toThrow(/forbidden/);
  });

  it("returns failed projects under activeProjectFailures", async () => {
    const t = testAs("ext-admin");
    await seedOperator(t, "ext-admin", "admin");
    await seedReadyProject(t, "u-1", "p-ready");
    await seedFailedProject(t, "u-1", "p-failed");

    const r = await t.query(api.admin.userProjects.blockers as any, {
      callerExternalId: "ext-admin",
      externalId: "u-1",
    }) as any;

    expect(r.activeProjectFailures.length).toBe(1);
    expect(r.activeProjectFailures[0].projectId).toBe("p-failed");
    expect(r.activeProjectFailures[0].buildLogTail).toBe("error: …");
  });
});
