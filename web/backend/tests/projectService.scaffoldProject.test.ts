/**
 * projectService.scaffoldProject() — unit tests
 *
 * Tests the Phase 3 scaffold-clone method that copies a scaffold template
 * into a generated project directory at build-start. The method:
 *
 *   1. Validates the scaffoldId against the list of supported scaffolds
 *   2. Copies every file from web/scaffolding/<scaffoldId>/ into the
 *      target project path via a reflink-capable `cp -r`, stripping
 *      .git/, .github/, tests/, e2e/, and lockfile variants. node_modules/
 *      is kept when present as an optional build-start optimization.
 *   3. Persists scaffoldId to .codebase-metadata.json on disk
 *   4. Calls the Convex internal.projects.setScaffoldId mutation so the
 *      projects table's scaffoldId field is in sync
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — scaffoldProject
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fsp } from "fs";
import path from "path";
import os from "os";

// Mock the Convex client so the test doesn't need a live Convex runtime.
// The mutation call is asserted separately from the filesystem behavior.
const mockConvexMutation = vi.fn();
vi.mock("../lib/convexClient.js", () => ({
  convexMutation: (...args: any[]) => mockConvexMutation(...args),
  convexQuery: vi.fn(),
  convexAction: vi.fn(),
}));

// Mock the metadata lib so we can assert what gets written without
// needing a real scaffold disk layout.
const mockReadMetadata = vi.fn();
const mockWriteMetadata = vi.fn();
vi.mock("../lib/metadata.js", () => ({
  readMetadata: (...args: any[]) => mockReadMetadata(...args),
  writeMetadata: (...args: any[]) => mockWriteMetadata(...args),
}));

import { ProjectService, defaultScaffoldSourcePath } from "../services/projectService.js";

// ─── Fixtures ──────────────────────────────────────────────────────────

let tmpScaffoldDir: string;
let tmpProjectDir: string;
let service: ProjectService;

beforeEach(async () => {
  tmpScaffoldDir = await fsp.mkdtemp(path.join(os.tmpdir(), "scaffold-src-"));
  tmpProjectDir = await fsp.mkdtemp(path.join(os.tmpdir(), "scaffold-dst-"));
  service = new ProjectService();
  mockConvexMutation.mockReset();
  mockReadMetadata.mockReset();
  mockWriteMetadata.mockReset();
  // Default: no existing metadata, writeMetadata resolves successfully
  mockReadMetadata.mockResolvedValue(null);
  mockWriteMetadata.mockResolvedValue(undefined);
  // Default: convex mutation resolves successfully
  mockConvexMutation.mockResolvedValue({ ok: true });
});

afterEach(async () => {
  await fsp.rm(tmpScaffoldDir, { recursive: true, force: true });
  await fsp.rm(tmpProjectDir, { recursive: true, force: true });
});

async function writeSourceFile(relPath: string, content: string) {
  const full = path.join(tmpScaffoldDir, relPath);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content, "utf-8");
}

async function fileExists(relPath: string): Promise<boolean> {
  try {
    await fsp.access(path.join(tmpProjectDir, relPath));
    return true;
  } catch {
    return false;
  }
}

async function readDestFile(relPath: string): Promise<string> {
  return fsp.readFile(path.join(tmpProjectDir, relPath), "utf-8");
}

/**
 * Stage a minimal scaffold-react layout in tmpScaffoldDir with a mix of
 * files that should be copied and files/dirs that should be excluded.
 */
async function stageReactScaffold() {
  // Content files (should be copied)
  await writeSourceFile("index.html", "<!doctype html><html></html>");
  await writeSourceFile("vite.config.ts", "export default {};");
  await writeSourceFile("tsconfig.json", "{}");
  await writeSourceFile("package.json", '{"name":"scaffold-react","scripts":{"build":"vite build"}}');
  await writeSourceFile("src/main.tsx", "export {};");
  await writeSourceFile("src/App.tsx", "export default () => null;");
  await writeSourceFile("src/components/Button.tsx", "export const Button = () => null;");
  await writeSourceFile("public/favicon.svg", "<svg></svg>");
  await writeSourceFile("RULES.md", "# Project Rules\n\n## Protected Files\n\n- index.html\n");

  // Excluded by convention (should NOT be copied)
  await writeSourceFile(".all-contributorsrc", "{}");
  await writeSourceFile(".git/HEAD", "ref: refs/heads/main");
  await writeSourceFile(".git/config", "[core]");
  await writeSourceFile(".husky/commit-msg", "echo commitlint");
  await writeSourceFile(".storybook/main.ts", "export default {};");
  await writeSourceFile(".vscode/settings.json", "{}");
  await writeSourceFile("DESIGN.md", "# Design");
  await writeSourceFile("Dockerfile", "FROM nginx");
  await writeSourceFile("LICENSE", "MIT");
  await writeSourceFile("README.md", "# Scaffold");
  await writeSourceFile("node_modules/react/package.json", "{}");
  await writeSourceFile("package-lock.json", '{"lockfileVersion":3}');
  await writeSourceFile("pnpm-lock.yaml", "lockfileVersion: 9");
  await writeSourceFile("yarn.lock", "# yarn lockfile v1");
  await writeSourceFile("bun.lock", '{"lockfileVersion":1}');
  await writeSourceFile("prettier.config.js", "export default {};");
  await writeSourceFile(".github/workflows/ci.yml", "name: CI");
  await writeSourceFile("tests/example.test.ts", "import { test } from 'vitest';");
  await writeSourceFile("e2e/example.spec.ts", "import { test } from '@playwright/test';");
  await writeSourceFile("src/App.test.tsx", "import { test } from 'vitest';");
  await writeSourceFile("src/components/Button.stories.tsx", "export default {};");
}

// ─── Happy paths ─────────────────────────────────────────────────────

describe("scaffoldProject() — happy paths", () => {
  it("resolves the production scaffold root independently of process.cwd()", async () => {
    const resolved = defaultScaffoldSourcePath("scaffold-react");

    expect(resolved).toContain(`${path.sep}web${path.sep}scaffolding${path.sep}scaffold-react`);
    expect(resolved).not.toContain(`${path.sep}CodeBaseDesign${path.sep}scaffolding${path.sep}scaffold-react`);
    await expect(fsp.access(resolved)).resolves.toBeUndefined();
  });

  it("resolves a preset id to its shared base directory", async () => {
    const resolved = defaultScaffoldSourcePath("scaffold-3d-arena");
    expect(resolved.endsWith(`${path.sep}scaffolding${path.sep}scaffold-3d`)).toBe(true);
    await expect(fsp.access(path.join(resolved, "presets", "arena", "src", "main.js"))).resolves.toBeUndefined();
  });

  it("copies all content files from the scaffold into the project dir", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir, // test override for the scaffold search path
      projectId: "test-1",
    });

    expect(await fileExists("index.html")).toBe(true);
    expect(await fileExists("vite.config.ts")).toBe(true);
    expect(await fileExists("tsconfig.json")).toBe(true);
    expect(await fileExists("package.json")).toBe(true);
    expect(await fileExists("src/main.tsx")).toBe(true);
    expect(await fileExists("src/App.tsx")).toBe(true);
    expect(await fileExists("src/components/Button.tsx")).toBe(true);
    expect(await fileExists("public/favicon.svg")).toBe(true);
  });

  it("copies RULES.md — the authoritative protected files list the validator reads", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "test-2",
    });

    expect(await fileExists("RULES.md")).toBe(true);
    const rulesContent = await readDestFile("RULES.md");
    expect(rulesContent).toContain("## Protected Files");
    expect(rulesContent).toContain("- index.html");
  });

  it("preserves file contents exactly", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "test-3",
    });

    const vite = await readDestFile("vite.config.ts");
    expect(vite).toBe("export default {};");
    const pkg = await readDestFile("package.json");
    expect(JSON.parse(pkg)).toMatchObject({ name: "scaffold-react" });
  });

  it("persists scaffoldId to .codebase-metadata.json via writeMetadata", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "test-4",
    });

    expect(mockWriteMetadata).toHaveBeenCalledTimes(1);
    const [writtenPath, writtenMetadata] = mockWriteMetadata.mock.calls[0]!;
    expect(writtenPath).toBe(tmpProjectDir);
    expect(writtenMetadata).toMatchObject({ scaffoldId: "scaffold-react" });
  });

  it("persists the scaffold-derived project type on every metadata surface", async () => {
    await stageReactScaffold();
    mockReadMetadata.mockResolvedValueOnce({
      projectType: "built-frontend",
      type: "built-frontend",
      metadata: { type: "built-frontend", status: "in_progress" },
    });

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-next",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "test-next-type",
    });

    const [, writtenMetadata] = mockWriteMetadata.mock.calls[0]!;
    expect(writtenMetadata).toMatchObject({
      scaffoldId: "scaffold-next",
      projectType: "nextjs",
      type: "nextjs",
      metadata: {
        scaffoldId: "scaffold-next",
        type: "nextjs",
        status: "in_progress",
      },
    });
  });

  it("calls Convex setScaffoldId mutation with the project id and scaffold id", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "test-5",
    });

    expect(mockConvexMutation).toHaveBeenCalledTimes(1);
    const [mutationRef, args] = mockConvexMutation.mock.calls[0]!;
    // The first arg is the function reference (internal.projects.setScaffoldId).
    // We can't easily assert the exact ref from a mocked convexClient, but we
    // can confirm the args were passed correctly.
    expect(args).toMatchObject({
      projectId: "test-5",
      scaffoldId: "scaffold-react",
    });
  });

  it("returns the list of copied file paths (relative to project root)", async () => {
    await stageReactScaffold();

    const result = await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "test-6",
    });

    expect(result.ok).toBe(true);
    expect(result.filesCopied.length).toBeGreaterThan(0);
    expect(result.filesCopied).toContain("index.html");
    expect(result.filesCopied).toContain("RULES.md");
    expect(result.filesCopied).toContain("src/main.tsx");
  });
});

// ─── Exclusions ──────────────────────────────────────────────────────

describe("scaffoldProject() — exclusions", () => {
  it("strips the scaffold's .git and initializes a fresh repo for the project", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "excl-1",
    });

    // Project has its own .git — without it, build commits walk up to
    // the parent repo and land with a destructive diff.
    expect(await fileExists(".git")).toBe(true);

    // The fresh repo has an initial commit tagged with the scaffold id,
    // proving the scaffold's original .git content was replaced (not kept).
    const { execFileSync } = await import("child_process");
    const logOutput = execFileSync("git", ["log", "--oneline", "-1"], {
      cwd: tmpProjectDir,
      encoding: "utf-8",
    });
    expect(logOutput).toContain("scaffold: scaffold-react");
  });

  it("copies an available node_modules cache through to the user project", async () => {
    // A hydrated deployment can still avoid a redundant install. Fresh clones
    // use needsInstall=true and do not depend on this cache being committed.
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "excl-2",
    });

    expect(await fileExists("node_modules")).toBe(true);
    expect(await fileExists("node_modules/react/package.json")).toBe(true);
  });

  it("keeps the npm lockfile used by the build sandbox and strips unsupported lockfiles", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "excl-3",
    });

    expect(await fileExists("package-lock.json")).toBe(true);
    expect(await fileExists("pnpm-lock.yaml")).toBe(false);
    expect(await fileExists("yarn.lock")).toBe(false);
    expect(await fileExists("bun.lock")).toBe(false);
  });

  it("excludes .github/ workflows", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "excl-4",
    });

    expect(await fileExists(".github/workflows/ci.yml")).toBe(false);
    expect(await fileExists(".github")).toBe(false);
  });

  it("excludes tests/ and e2e/ directories (scaffold author's own tests, not user's)", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "excl-5",
    });

    expect(await fileExists("tests/example.test.ts")).toBe(false);
    expect(await fileExists("e2e/example.spec.ts")).toBe(false);
  });

  it("strips authoring, docs, and sample test/story files from generated projects", async () => {
    await stageReactScaffold();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "excl-6",
    });

    expect(await fileExists(".all-contributorsrc")).toBe(false);
    expect(await fileExists(".husky")).toBe(false);
    expect(await fileExists(".storybook")).toBe(false);
    expect(await fileExists(".vscode")).toBe(false);
    expect(await fileExists("DESIGN.md")).toBe(false);
    expect(await fileExists("Dockerfile")).toBe(false);
    expect(await fileExists("LICENSE")).toBe(false);
    expect(await fileExists("README.md")).toBe(false);
    expect(await fileExists("prettier.config.js")).toBe(false);
    expect(await fileExists("src/App.test.tsx")).toBe(false);
    expect(await fileExists("src/components/Button.stories.tsx")).toBe(false);
  });
});

// ─── Validation ──────────────────────────────────────────────────────

describe("scaffoldProject() — validation", () => {
  it("rejects an unknown scaffoldId", async () => {
    await stageReactScaffold();

    await expect(
      service.scaffoldProject({
        projectPath: tmpProjectDir,
        scaffoldId: "scaffold-nonexistent" as any,
        scaffoldSourcePath: tmpScaffoldDir,
        projectId: "val-1",
      }),
    ).rejects.toThrow(/unknown.*scaffold/i);
  });

  it("rejects when the scaffold source directory does not exist", async () => {
    await expect(
      service.scaffoldProject({
        projectPath: tmpProjectDir,
        scaffoldId: "scaffold-react",
        scaffoldSourcePath: "/tmp/this-does-not-exist-scaffold-test",
        projectId: "val-2",
      }),
    ).rejects.toThrow();
  });

  it("does not write Convex metadata if the filesystem copy fails", async () => {
    // Point at a non-existent source so the copy fails before we reach Convex.
    await expect(
      service.scaffoldProject({
        projectPath: tmpProjectDir,
        scaffoldId: "scaffold-react",
        scaffoldSourcePath: "/tmp/this-does-not-exist-scaffold-test",
        projectId: "val-3",
      }),
    ).rejects.toThrow();

    expect(mockConvexMutation).not.toHaveBeenCalled();
    expect(mockWriteMetadata).not.toHaveBeenCalled();
  });

  it("accepts every supported app scaffold id", async () => {
    await stageReactScaffold();
    const supported = [
      "scaffold-react",
      "scaffold-vanilla",
      "scaffold-next",
    ] as const;

    for (const scaffoldId of supported) {
      const destDir = await fsp.mkdtemp(path.join(os.tmpdir(), `scaffold-ok-${scaffoldId}-`));
      try {
        await service.scaffoldProject({
          projectPath: destDir,
          scaffoldId,
          scaffoldSourcePath: tmpScaffoldDir,
          projectId: `sup-${scaffoldId}`,
        });
      } finally {
        await fsp.rm(destDir, { recursive: true, force: true });
      }
    }

    expect(mockConvexMutation).toHaveBeenCalledTimes(supported.length);
  });
});

// ─── Resilience ──────────────────────────────────────────────────────

describe("scaffoldProject() — resilience", () => {
  it("does not throw if Convex mutation fails — filesystem clone still succeeds", async () => {
    await stageReactScaffold();
    mockConvexMutation.mockRejectedValueOnce(new Error("Convex network error"));

    // The filesystem copy completes before the Convex call, so even if
    // Convex fails, the project files are on disk. We still expect the
    // method to complete without throwing (Convex is eventually consistent
    // — the next scaffold-clone retry or subsequent build will sync).
    const result = await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "res-1",
    });

    expect(result.ok).toBe(true);
    expect(await fileExists("index.html")).toBe(true);
    expect(result.convexSynced).toBe(false);
  });

  it("reports convexSynced:true on success", async () => {
    await stageReactScaffold();

    const result = await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "res-2",
    });

    expect(result.ok).toBe(true);
    expect(result.convexSynced).toBe(true);
  });
});

// ─── Presets ─────────────────────────────────────────────────────────

/**
 * A shared base (engine) with two presets, laid out like scaffold-3d: the
 * shell and reference game live only under presets/<name>/.
 */
async function stagePresetBase() {
  await writeSourceFile("package.json", '{"name":"codebase-scaffold-3d","scripts":{"codebase:check":"node .codebase/codebase-check.mjs"}}');
  await writeSourceFile("src/engine.js", "export const engine = 'shared';");
  await writeSourceFile("styles/game.css", "html { background: #000 }");
  await writeSourceFile("RULES.md", "# Project Rules\n\n## Scaffold Invariants\n");
  await writeSourceFile(".codebase/scaffold-manifest.json", JSON.stringify({
    scaffoldId: "scaffold-3d",
    presets: ["arena", "runner"],
    entryFiles: ["index.html", "src/main.js", "src/engine.js", "package.json"],
    needsInstall: false,
  }));
  await writeSourceFile("presets/arena/index.html", "<title>3D Arena</title>");
  await writeSourceFile("presets/arena/src/main.js", "// arena reference game");
  await writeSourceFile("presets/arena/DESIGN.md", "# Arena feel");
  await writeSourceFile("presets/runner/index.html", "<title>3D Runner</title>");
  await writeSourceFile("presets/runner/src/main.js", "// runner reference game");
  await writeSourceFile("presets/runner/DESIGN.md", "# Runner feel");
}

describe("scaffoldProject() — preset overlay", () => {
  it("copies the base, overlays the preset, and drops the other presets", async () => {
    await stagePresetBase();

    const result = await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-3d-arena",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "preset-1",
    });

    expect(result.ok).toBe(true);
    expect(await readDestFile("index.html")).toContain("3D Arena");
    expect(await readDestFile("src/main.js")).toContain("arena reference game");
    expect(await readDestFile("src/engine.js")).toContain("shared");
    expect(await fileExists("presets")).toBe(false);
    expect(await fileExists("presets/runner/index.html")).toBe(false);
    expect(result.filesCopied).not.toEqual(expect.arrayContaining([expect.stringMatching(/^presets\//)]));
  });

  it("writes the project manifest under the routing id with the preset recorded", async () => {
    await stagePresetBase();

    await service.scaffoldProject({
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-3d-runner",
      scaffoldSourcePath: tmpScaffoldDir,
      projectId: "preset-2",
    });

    const manifest = JSON.parse(await readDestFile(".codebase/scaffold-manifest.json"));
    expect(manifest.scaffoldId).toBe("scaffold-3d-runner");
    expect(manifest.preset).toBe("runner");
    expect(manifest).not.toHaveProperty("presets");
    expect(manifest.entryFiles).toContain("src/main.js");
    // The id every downstream reader keys on is the routing id, not the base.
    expect(mockWriteMetadata).toHaveBeenCalledWith(
      tmpProjectDir,
      expect.objectContaining({ scaffoldId: "scaffold-3d-runner", type: "static" }),
    );
  });

  it("refuses a preset whose overlay directory is missing and leaves the destination untouched", async () => {
    await stagePresetBase();
    await fsp.rm(path.join(tmpScaffoldDir, "presets", "arena"), { recursive: true });

    await expect(
      service.scaffoldProject({
        projectPath: tmpProjectDir,
        scaffoldId: "scaffold-3d-arena",
        scaffoldSourcePath: tmpScaffoldDir,
        projectId: "preset-3",
      }),
    ).rejects.toThrow();

    expect(await fileExists("src/engine.js")).toBe(false);
    expect(mockConvexMutation).not.toHaveBeenCalled();
  });
});
