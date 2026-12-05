/**
 * Convex projects — previewState logic unit tests
 *
 * Tests the pure decision functions that back the two internalMutations
 * in projects.ts:
 *   - computeSetLatestBuildIdPatch — called at build-start
 *   - computeSetPreviewStatePatch — called after the validator runs
 *   - truncateBuildLog — defense-in-depth buildLog trimming
 *   - deriveProjectStatus — legacy projects.status sync
 *
 * These are pure functions over plain data, so no Convex runtime is
 * needed. The actual mutation handlers in projects.ts are thin wrappers
 * that load the project row and apply the patch returned by these
 * functions. See web/convex/lib/previewStateLogic.ts.
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — Convex propagation contract
 */
import { describe, it, expect } from "vitest";
import {
  computeSetLatestBuildIdPatch,
  computeSetPreviewStatePatch,
  extractLastReady,
  truncateBuildLog,
  deriveProjectStatus,
  BUILD_LOG_MAX_CHARS,
  type ActivePreview,
  type PreviewState,
  type ProjectRowForPreviewLogic,
} from "../previewStateLogic";

const FROZEN_NOW = 1_775_000_000_000;

// ─── computeSetLatestBuildIdPatch ─────────────────────────────────────

describe("computeSetLatestBuildIdPatch", () => {
  it("writes latestBuildId + previewState:'building' + status:'building' atomically", () => {
    const patch = computeSetLatestBuildIdPatch("build-abc", FROZEN_NOW);
    expect(patch).toEqual({
      latestBuildId: "build-abc",
      previewState: {
        status: "building",
        buildId: "build-abc",
        validatedAt: FROZEN_NOW,
      },
      status: "building",
      updatedAt: FROZEN_NOW,
    });
  });

  it("defaults validatedAt to Date.now() when not explicitly passed", () => {
    const before = Date.now();
    const patch = computeSetLatestBuildIdPatch("build-1");
    const after = Date.now();
    expect(patch.previewState.validatedAt).toBeGreaterThanOrEqual(before);
    expect(patch.previewState.validatedAt).toBeLessThanOrEqual(after);
    expect(patch.updatedAt).toEqual(patch.previewState.validatedAt);
  });

  it("uses the provided buildId in both latestBuildId and previewState.buildId", () => {
    const patch = computeSetLatestBuildIdPatch("xyz", FROZEN_NOW);
    expect(patch.latestBuildId).toBe("xyz");
    expect(patch.previewState.buildId).toBe("xyz");
  });

  it("carries the last ready preview through the building state", () => {
    const previousReady: PreviewState = {
      status: "ready",
      entry: "",
      baseDir: "",
      proxyMode: true,
      proxyPort: 9101,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW - 1000,
    };

    const patch = computeSetLatestBuildIdPatch("build-next", FROZEN_NOW, previousReady);

    expect(patch.previewState.status).toBe("building");
    expect((patch.previewState as any).lastReady).toEqual({
      entry: "",
      baseDir: "",
      proxyMode: true,
      proxyPort: 9101,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW - 1000,
    });
    expect(patch.activePreview).toEqual({
      entry: "",
      baseDir: "",
      proxyMode: true,
      proxyPort: 9101,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW - 1000,
      source: "last-green",
      updatedAt: FROZEN_NOW,
      lastHealthyAt: FROZEN_NOW - 1000,
    });
  });

  it("preserves an existing active preview lease at build start", () => {
    const activePreview: ActivePreview = {
      entry: "",
      baseDir: "",
      proxyMode: true,
      proxyPort: 9101,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW - 1000,
      source: "current",
      updatedAt: FROZEN_NOW - 900,
      lastHealthyAt: FROZEN_NOW - 1000,
    };

    const patch = computeSetLatestBuildIdPatch(
      "build-next",
      FROZEN_NOW,
      undefined,
      activePreview,
    );

    expect(patch.previewState.status).toBe("building");
    expect(patch.activePreview).toBe(activePreview);
  });
});

// ─── computeSetPreviewStatePatch — happy paths ────────────────────────

describe("computeSetPreviewStatePatch — happy paths", () => {
  const projectBuilding: ProjectRowForPreviewLogic = {
    latestBuildId: "build-1",
    status: "building",
  };

  it("accepts a 'ready' state for a matching buildId", () => {
    const state: PreviewState = {
      status: "ready",
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(projectBuilding, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
    expect(patch!.previewState).toEqual(state);
    expect(patch!.status).toBe("completed");
    expect(patch!.updatedAt).toBe(FROZEN_NOW);
    expect(patch!.activePreview).toEqual({
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
      source: "current",
      updatedAt: FROZEN_NOW,
      lastHealthyAt: FROZEN_NOW,
    });
  });

  it("accepts a 'failed' state with full error details", () => {
    const state: PreviewState = {
      status: "failed",
      error: {
        reason: "missing-entry",
        missing: ["index.html", "src/main.tsx"],
        hint: "Vite needs index.html at the project root.",
      },
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(projectBuilding, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
    expect(patch!.previewState.status).toBe("failed");
    expect((patch!.previewState as any).error.reason).toBe("missing-entry");
    expect((patch!.previewState as any).error.missing).toEqual(["index.html", "src/main.tsx"]);
    // A QA-failed preview must stay distinguishable from a completed one so
    // downstream consumers (turn debit, version surfacing) can gate on it.
    expect(patch!.status).toBe("failed");
  });

  it("carries the last ready preview through a failed state", () => {
    const projectWithLastReady: ProjectRowForPreviewLogic = {
      latestBuildId: "build-2",
      status: "building",
      previewState: {
        status: "building",
        buildId: "build-2",
        validatedAt: FROZEN_NOW - 500,
        lastReady: {
          entry: "dist/index.html",
          baseDir: "dist",
          proxyMode: false,
          buildId: "build-1",
          validatedAt: FROZEN_NOW - 1000,
        },
      },
    };
    const failed: PreviewState = {
      status: "failed",
      error: { reason: "build-error", hint: "Build failed." },
      buildId: "build-2",
      validatedAt: FROZEN_NOW,
    };

    const patch = computeSetPreviewStatePatch(projectWithLastReady, failed, FROZEN_NOW);

    expect(patch).not.toBeNull();
    expect(patch!.previewState.status).toBe("failed");
    expect((patch!.previewState as any).lastReady).toEqual(projectWithLastReady.previewState!.lastReady);
    expect(patch!.status).toBe("failed");
    expect(patch!.activePreview).toEqual({
      ...projectWithLastReady.previewState!.lastReady,
      source: "last-green",
      updatedAt: FROZEN_NOW,
      lastHealthyAt: FROZEN_NOW - 1000,
    });
  });

  it("preserves the active preview when a newer build fails", () => {
    const activePreview: ActivePreview = {
      entry: "",
      baseDir: "",
      proxyMode: true,
      proxyPort: 9101,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW - 1000,
      source: "current",
      updatedAt: FROZEN_NOW - 900,
      lastHealthyAt: FROZEN_NOW - 1000,
    };
    const projectWithActivePreview: ProjectRowForPreviewLogic = {
      latestBuildId: "build-2",
      status: "building",
      activePreview,
    };
    const failed: PreviewState = {
      status: "failed",
      error: { reason: "build-error", hint: "Build failed." },
      buildId: "build-2",
      validatedAt: FROZEN_NOW,
    };

    const patch = computeSetPreviewStatePatch(projectWithActivePreview, failed, FROZEN_NOW);

    expect(patch).not.toBeNull();
    expect(patch!.previewState.status).toBe("failed");
    expect(patch!.activePreview).toBe(activePreview);
  });

  it("accepts a 'ready' state with proxyMode + proxyPort for server projects", () => {
    const state: PreviewState = {
      status: "ready",
      entry: "",
      baseDir: "",
      proxyMode: true,
      proxyPort: 9101,
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(projectBuilding, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
    expect((patch!.previewState as any).proxyMode).toBe(true);
    expect((patch!.previewState as any).proxyPort).toBe(9101);
    expect(patch!.status).toBe("completed");
  });

  it("accepts a 'building' state as a no-op progression", () => {
    // Not a typical flow (setLatestBuildId writes building), but setPreviewState
    // should handle it if called with a 'building' shape directly.
    const state: PreviewState = {
      status: "building",
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(projectBuilding, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
    expect(patch!.previewState.status).toBe("building");
    expect(patch!.status).toBe("building");
  });

  it("accepts a 'canceled' state and preserves the last ready preview", () => {
    const projectWithLastReady: ProjectRowForPreviewLogic = {
      latestBuildId: "build-2",
      status: "building",
      previewState: {
        status: "ready",
        entry: "dist/index.html",
        baseDir: "dist",
        proxyMode: false,
        buildId: "build-1",
        validatedAt: FROZEN_NOW - 1000,
      },
    };
    const state: PreviewState = {
      status: "canceled",
      reason: "user-cancelled",
      buildId: "build-2",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(projectWithLastReady, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
    expect(patch!.previewState.status).toBe("canceled");
    expect((patch!.previewState as any).lastReady).toEqual({
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-1",
      validatedAt: FROZEN_NOW - 1000,
    });
    expect(patch!.status).toBe("canceled");
    expect(patch!.activePreview).toEqual(expect.objectContaining({
      source: "last-green",
      buildId: "build-1",
    }));
  });

  it("accepts a write when the project has no latestBuildId set yet (legacy project)", () => {
    const legacyProject: ProjectRowForPreviewLogic = {
      latestBuildId: undefined,
      status: "created",
    };
    const state: PreviewState = {
      status: "ready",
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(legacyProject, state, FROZEN_NOW);
    // No latestBuildId means the race-protection check doesn't fire — accept the write.
    expect(patch).not.toBeNull();
    expect(patch!.status).toBe("completed");
  });
});

// ─── computeSetPreviewStatePatch — race protection ────────────────────

describe("computeSetPreviewStatePatch — race protection", () => {
  it("returns null when the incoming buildId does not match latestBuildId", () => {
    const project: ProjectRowForPreviewLogic = {
      latestBuildId: "build-2", // the newer build is in flight
      status: "building",
    };
    const staleState: PreviewState = {
      status: "ready",
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-1", // older build — stale
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(project, staleState, FROZEN_NOW);
    expect(patch).toBeNull();
  });

  it("returns a patch when the incoming buildId matches latestBuildId", () => {
    const project: ProjectRowForPreviewLogic = {
      latestBuildId: "build-current",
      status: "building",
    };
    const state: PreviewState = {
      status: "ready",
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-current",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(project, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
  });

  it("discards a stale failed write when a newer build has superseded it", () => {
    const project: ProjectRowForPreviewLogic = {
      latestBuildId: "build-5",
      status: "building",
    };
    const staleFailed: PreviewState = {
      status: "failed",
      error: { reason: "build-error", hint: "stale failure" },
      buildId: "build-3",
      validatedAt: FROZEN_NOW,
    };
    expect(computeSetPreviewStatePatch(project, staleFailed, FROZEN_NOW)).toBeNull();
  });
});

// ─── truncateBuildLog ─────────────────────────────────────────────────

describe("truncateBuildLog", () => {
  it("truncates buildLog to BUILD_LOG_MAX_CHARS, preserving the tail", () => {
    const longLog = "head-content" + "x".repeat(10_000) + "tail-marker";
    const failed: PreviewState = {
      status: "failed",
      error: { reason: "build-error", buildLog: longLog, hint: "..." },
      buildId: "b1",
      validatedAt: FROZEN_NOW,
    };
    const result = truncateBuildLog(failed);
    expect(result.status).toBe("failed");
    if (result.status === "failed") {
      expect(result.error.buildLog!.length).toBe(BUILD_LOG_MAX_CHARS);
      expect(result.error.buildLog!.endsWith("tail-marker")).toBe(true);
      expect(result.error.buildLog!.includes("head-content")).toBe(false);
    }
  });

  it("leaves a short buildLog unchanged", () => {
    const shortLog = "Error: missing import at line 42";
    const failed: PreviewState = {
      status: "failed",
      error: { reason: "build-error", buildLog: shortLog, hint: "Fix the import." },
      buildId: "b1",
      validatedAt: FROZEN_NOW,
    };
    const result = truncateBuildLog(failed);
    if (result.status === "failed") {
      expect(result.error.buildLog).toBe(shortLog);
    }
  });

  it("is a no-op for a 'ready' state (no error to touch)", () => {
    const ready: PreviewState = {
      status: "ready",
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "b1",
      validatedAt: FROZEN_NOW,
    };
    expect(truncateBuildLog(ready)).toBe(ready);
  });

  it("is a no-op for a 'building' state (no error to touch)", () => {
    const building: PreviewState = {
      status: "building",
      buildId: "b1",
      validatedAt: FROZEN_NOW,
    };
    expect(truncateBuildLog(building)).toBe(building);
  });

  it("leaves a failed state without a buildLog unchanged", () => {
    const failedNoLog: PreviewState = {
      status: "failed",
      error: { reason: "missing-entry", hint: "Missing entry file." },
      buildId: "b1",
      validatedAt: FROZEN_NOW,
    };
    expect(truncateBuildLog(failedNoLog)).toBe(failedNoLog);
  });
});

describe("extractLastReady", () => {
  it("extracts ready preview fields from a ready state", () => {
    const ready: PreviewState = {
      status: "ready",
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW,
    };

    expect(extractLastReady(ready)).toEqual({
      entry: "dist/index.html",
      baseDir: "dist",
      proxyMode: false,
      buildId: "build-ready",
      validatedAt: FROZEN_NOW,
    });
  });
});

// ─── deriveProjectStatus ──────────────────────────────────────────────

describe("deriveProjectStatus", () => {
  it("maps 'building' previewState to 'building' project status", () => {
    expect(deriveProjectStatus("building", "created")).toBe("building");
    expect(deriveProjectStatus("building", "completed")).toBe("building");
  });

  it("maps 'ready' previewState to 'completed' project status", () => {
    expect(deriveProjectStatus("ready", "building")).toBe("completed");
    expect(deriveProjectStatus("ready", "created")).toBe("completed");
  });

  it("maps 'failed' previewState to 'failed' project status (not 'completed')", () => {
    // 'failed' stays distinguishable from 'completed' so downstream consumers
    // (success-gated turn debit, history surfacing, list filters) can tell a
    // QA-passed build apart from one whose output is not previewable.
    expect(deriveProjectStatus("failed", "building")).toBe("failed");
    expect(deriveProjectStatus("failed", "created")).toBe("failed");
  });

  it("maps 'canceled' previewState to 'canceled' project status", () => {
    expect(deriveProjectStatus("canceled", "building")).toBe("canceled");
    expect(deriveProjectStatus("canceled", "completed")).toBe("canceled");
  });
});

// ─── Integration: setPreviewState patch with buildLog truncation ──────

describe("computeSetPreviewStatePatch — buildLog truncation", () => {
  it("truncates buildLog to 4000 chars at the patch boundary", () => {
    const project: ProjectRowForPreviewLogic = {
      latestBuildId: "build-1",
      status: "building",
    };
    const longLog = "x".repeat(10_000);
    const state: PreviewState = {
      status: "failed",
      error: {
        reason: "build-error",
        buildLog: longLog,
        hint: "Build failed — see log.",
      },
      buildId: "build-1",
      validatedAt: FROZEN_NOW,
    };
    const patch = computeSetPreviewStatePatch(project, state, FROZEN_NOW);
    expect(patch).not.toBeNull();
    if (patch && patch.previewState.status === "failed") {
      expect(patch.previewState.error.buildLog!.length).toBe(BUILD_LOG_MAX_CHARS);
      expect(patch.previewState.error.buildLog!.endsWith("x".repeat(100))).toBe(true);
    }
  });
});
