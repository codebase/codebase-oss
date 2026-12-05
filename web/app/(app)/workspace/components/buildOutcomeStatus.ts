import type { BuildOutcome } from "../types";

export function isUnsuccessfulBuildOutcome(outcome: BuildOutcome): boolean {
  return outcome !== null && outcome !== "success";
}

export function getBuildTerminalLabel(
  outcome: BuildOutcome,
  buildCompleted: boolean,
): "Build complete" | "Build failed" | "Build stopped" | "Build rolled back" | "Build needs attention" | null {
  if (outcome === "incomplete") return "Build needs attention";
  if (outcome === "aborted") return "Build stopped";
  if (outcome === "rolled-back") return "Build rolled back";
  if (outcome === "qa-failed" || outcome === "failed") return "Build failed";
  if (buildCompleted) return "Build complete";
  return null;
}
