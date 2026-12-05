import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { api, internal } from "../_generated/api";
import { testAnon } from "./auth.helpers";

const journey = { probe: "agent-journey-smoke", passed: 22, total: 22, durationMs: 611_000 };
const publish = { probe: "publish scaffold-react", passed: 14, total: 14 };
const base = { probe: "base-agent-probe", passed: 15, total: 15, notes: "recipe game" };

describe("proofRuns", () => {
  it("answers null before any run is recorded", async () => {
    const t = testAnon();
    expect(await t.query(api.proofRuns.latest, {})).toBeNull();
  });

  it("records a run and serves the newest one, stripped to the public fields", async () => {
    const t = testAnon();
    await t.mutation(internal.proofRuns.record, { releaseSha: "abc1234", releaseName: "engine31", runs: [journey] });
    const second = await t.mutation(internal.proofRuns.record, {
      releaseSha: "def5678",
      releaseName: "engine32",
      runs: [journey, publish, base],
    });
    expect(second.ok).toBe(true);

    const latest = await t.query(api.proofRuns.latest, {});
    expect(latest).toEqual({
      releaseSha: "def5678",
      releaseName: "engine32",
      recordedAt: second.recordedAt,
      ok: true,
      runs: [journey, publish, base],
    });
    expect(Object.keys(latest ?? {})).not.toContain("_id");
    expect(Object.keys(latest ?? {})).not.toContain("_creationTime");
  });

  it("marks the run not ok when any probe missed a check or ran none", async () => {
    const t = testAnon();
    const failed = await t.mutation(internal.proofRuns.record, {
      releaseSha: "a1b2c3d",
      releaseName: "engine33",
      runs: [journey, { ...publish, passed: 13, notes: "failed: rollback serves the earlier deploy" }],
    });
    expect(failed.ok).toBe(false);
    const empty = await t.mutation(internal.proofRuns.record, {
      releaseSha: "a1b2c3d",
      releaseName: "engine33",
      runs: [{ probe: "base-agent-probe", passed: 0, total: 0 }],
    });
    expect(empty.ok).toBe(false);
    expect((await t.query(api.proofRuns.latest, {}))?.ok).toBe(false);
  });

  it("exposes only the read side publicly; recording is internal", () => {
    const source = readFileSync(new URL("../proofRuns.ts", import.meta.url), "utf8");
    expect(source).toMatch(/export const record = internalMutation\(/);
    expect(source).toMatch(/export const latest = query\(/);
    expect(source).not.toMatch(/export const \w+ = mutation\(/);
  });
});
