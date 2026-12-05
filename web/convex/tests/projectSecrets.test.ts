import { describe, expect, it } from "vitest";
import { internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

/**
 * projectSecrets has no public surface. Every function is internal*, so the
 * browser cannot reach project secrets at all — the Express bridge holds the
 * admin key, authenticates the caller itself, and passes the verified
 * `callerUserId` down.
 *
 * This file pins the internal lifecycle behaviour. The companion guard that no
 * export drifts back to a public `query`/`mutation` is a source-level check and
 * lives in web/backend/tests/convexSensitiveInternal.test.ts (it needs `fs`,
 * which the Convex V8 runtime does not provide).
 */

const projectArgs = {
  projectId: "secret-project",
  uuid: "secret-project-uuid",
  userId: "owner",
  sessionId: "secret-project-session",
  slug: "secret-project",
  name: "Secret Project",
  projectDir: "/tmp/secret-project",
  type: "static",
  visibility: "private" as const,
};

const keyArgs = {
  projectId: projectArgs.projectId,
  callerUserId: projectArgs.userId,
  wrappedDekCiphertext: "wrapped-ciphertext",
  wrappedDekIv: "wrapped-iv",
  wrappedDekTag: "wrapped-tag",
  kekVersion: 1,
};

const secretArgs = {
  projectId: projectArgs.projectId,
  callerUserId: projectArgs.userId,
  keyName: "API_TOKEN",
  valueCiphertext: "value-ciphertext",
  valueIv: "value-iv",
  valueTag: "value-tag",
  valueFingerprint: "...abc123",
  scope: "both" as const,
};

describe("projectSecrets authorization", () => {
  it("runs the owner metadata lifecycle through the internal namespace", async () => {
    const base = testAnon();
    const owner = base.withIdentity({ subject: "owner" });
    await owner.mutation(internal.projects.create, projectArgs);

    await base.mutation(internal.projectSecrets.ensureProjectKey, keyArgs);
    await base.mutation(internal.projectSecrets.setSecret, secretArgs);

    const wrapped = await base.query(internal.projectSecrets.getProjectKey, {
      projectId: projectArgs.projectId,
      callerUserId: "owner",
    });
    expect(wrapped?.wrappedDekCiphertext).toBe("wrapped-ciphertext");

    const listed = await base.query(internal.projectSecrets.listForProject, {
      projectId: projectArgs.projectId,
      callerUserId: "owner",
    });
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ keyName: "API_TOKEN", scope: "both" });
    // Listing returns metadata only — never the encrypted material.
    expect(listed[0]).not.toHaveProperty("valueCiphertext");
    expect(listed[0]).not.toHaveProperty("valueIv");
    expect(listed[0]).not.toHaveProperty("valueTag");

    const events = await base.query(internal.projectSecrets.recentEvents, {
      projectId: projectArgs.projectId,
      callerUserId: "owner",
    });
    expect(events[0]).toMatchObject({ keyName: "API_TOKEN", action: "set" });

    await base.mutation(internal.projectSecrets.deleteSecret, {
      projectId: projectArgs.projectId,
      callerUserId: "owner",
      keyName: "API_TOKEN",
    });
    expect(
      await base.query(internal.projectSecrets.listForProject, {
        projectId: projectArgs.projectId,
        callerUserId: "owner",
      }),
    ).toEqual([]);
  });
});
