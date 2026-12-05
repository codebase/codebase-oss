import { describe, expect, it } from "vitest";
import { getBuildTerminalLabel, isUnsuccessfulBuildOutcome } from "./buildOutcomeStatus";

describe("build outcome status", () => {
  it.each(["qa-failed", "rolled-back", "failed", "aborted"] as const)(
    "treats %s as unsuccessful",
    (outcome) => expect(isUnsuccessfulBuildOutcome(outcome)).toBe(true),
  );

  it("does not treat success or an in-flight build as unsuccessful", () => {
    expect(isUnsuccessfulBuildOutcome("success")).toBe(false);
    expect(isUnsuccessfulBuildOutcome(null)).toBe(false);
  });

  it("uses honest terminal labels", () => {
    expect(getBuildTerminalLabel("success", true)).toBe("Build complete");
    expect(getBuildTerminalLabel("qa-failed", true)).toBe("Build failed");
    expect(getBuildTerminalLabel("failed", true)).toBe("Build failed");
    expect(getBuildTerminalLabel("incomplete", true)).toBe("Build needs attention");
    expect(getBuildTerminalLabel("aborted", true)).toBe("Build stopped");
    expect(getBuildTerminalLabel("rolled-back", true)).toBe("Build rolled back");
    expect(getBuildTerminalLabel(null, false)).toBeNull();
  });
});
