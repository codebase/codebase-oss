import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import { testAs } from "./auth.helpers";

const PUBLISH_ARGS = {
  projectId: "proj-analytics",
  userId: "owner-1",
  title: "Analytics App",
  description: "A test app",
  originalPrompt: "build an app",
  tags: ["analytics"],
  sourceProjectDir: "/tmp/proj",
  snapshotDir: "/tmp/snap",
};

describe("publishedAnalytics", () => {
  it("records cookie-free page views and returns owner aggregates", async () => {
    const t = testAs("owner-1");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);

    await t.mutation(internal.publishedAnalytics.recordPageView, {
      projectId: "proj-analytics",
      path: "/pricing",
      referrerHost: "example.com",
      deviceType: "mobile",
      browser: "chrome",
    });
    await t.mutation(internal.publishedAnalytics.recordPageView, {
      projectId: "proj-analytics",
      path: "/pricing",
      referrerHost: "direct",
      deviceType: "desktop",
      browser: "safari",
    });

    const summary = await t.query(api.publishedAnalytics.summaryForProject, {
      projectId: "proj-analytics",
      userId: "owner-1",
      windowDays: 30,
    });

    expect(summary).toMatchObject({
      projectId: "proj-analytics",
      totalViews: 2,
      lifetimeViews: 2,
    });
    expect(summary!.topPages[0]).toEqual({ value: "/pricing", count: 2 });
    expect(summary!.referrers).toEqual(expect.arrayContaining([{ value: "example.com", count: 1 }]));
    expect(summary!.devices).toEqual(expect.arrayContaining([{ value: "mobile", count: 1 }]));
  });

  it("does not expose owner analytics to another user", async () => {
    const t = testAs("other-user");
    await t.mutation(internal.gallery.publish, PUBLISH_ARGS);

    const summary = await t.query(api.publishedAnalytics.summaryForProject, {
      projectId: "proj-analytics",
      userId: "other-user",
      windowDays: 30,
    });

    expect(summary).toBeNull();
  });
});
