/**
 * buildValidator — validate() unit tests
 *
 * Tests the validator gate that decides whether a finished build is previewable.
 * The validator is a pure function over disk state — no network, no mutations,
 * just fs.access / fs.readFile / HTML parsing.
 *
 * Covers:
 *   - Scaffold-aware happy path (scaffoldId present, RULES.md honored)
 *   - Failure classification: build-error, missing-entry, no-output, unknown
 *   - RULES.md fallback (missing/unparseable → hardcoded fallback list)
 *   - RULES.md-always-protected rule (even when absent from the list)
 *
 * This test is the TDD driver for the Phase 2 `validate()` function added
 * to web/backend/codex/buildValidator.js alongside the legacy
 * `serverSideValidate()`. The legacy function remains in place and is not
 * covered by this test — it is exercised by the existing preview-scaffolding
 * tests.
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — Validator logic
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { promises as fsp } from "fs";
import path from "path";
import os from "os";
import { serverSideValidate, validate } from "../codex/buildValidator.js";

// ─── Test fixture: a throwaway project directory on tmpfs ──────────────

let tmpProjectDir: string;

beforeEach(async () => {
  tmpProjectDir = await fsp.mkdtemp(path.join(os.tmpdir(), "validator-test-"));
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await fsp.rm(tmpProjectDir, { recursive: true, force: true });
});

// ─── Helpers ─────────────────────────────────────────────────────────────

async function writeFile(relPath: string, content: string) {
  const full = path.join(tmpProjectDir, relPath);
  await fsp.mkdir(path.dirname(full), { recursive: true });
  await fsp.writeFile(full, content, "utf-8");
}

/**
 * Stage a minimal scaffold-react project on disk: source files + RULES.md
 * with the protected-files list + a successful dist/ build output with
 * resolvable script references.
 */
async function stageReactScaffold(opts: { buildOutput?: boolean; withRules?: boolean } = {}) {
  const { buildOutput = true, withRules = true } = opts;
  // Source files
  await writeFile("index.html", '<script type="module" src="/src/main.tsx"></script>');
  await writeFile("vite.config.ts", "export default {}");
  await writeFile("tsconfig.json", "{}");
  await writeFile("tsconfig.node.json", "{}");
  await writeFile("package.json", '{"name":"x","scripts":{"build":"vite build"}}');
  await writeFile("src/main.tsx", "export {};");
  await writeFile("src/App.tsx", "export default () => null;");
  // RULES.md with the scaffold-react protected files list
  if (withRules) {
    await writeFile(
      "RULES.md",
      `# Project Rules

## Protected Files

- index.html
- vite.config.ts
- tsconfig.json
- tsconfig.node.json
- package.json
- src/main.tsx
- src/App.tsx

## Coding Standards
`,
    );
  }
  // Build output
  if (buildOutput) {
    await writeFile(
      "dist/index.html",
      '<script src="./assets/index-abc.js"></script><link rel="stylesheet" href="./assets/index-abc.css" />',
    );
    await writeFile("dist/assets/index-abc.js", "console.log(1);");
    await writeFile("dist/assets/index-abc.css", "body{}");
  }
}

// ─── Scaffold-aware happy paths ───────────────────────────────────────

describe("validate() — scaffold-react happy path", () => {
  it("returns ok:true with entry + baseDir when a scaffold-react build succeeds", async () => {
    await stageReactScaffold();
    const result = await validate({
      projectId: "happy-1",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry).toBe("dist/index.html");
      expect(result.baseDir).toBe("dist");
      expect(result.proxyMode).toBe(false);
    }
  });

  it("uses the protected files list from RULES.md — custom path honored", async () => {
    await stageReactScaffold();
    // Override RULES.md with a custom protected file that DOES exist
    await writeFile(
      "RULES.md",
      "# Project Rules\n\n## Protected Files\n\n- index.html\n- package.json\n- src/main.tsx\n",
    );
    const result = await validate({
      projectId: "happy-2",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
  });

  it("reports missing RULES inventory without rejecting executable output", async () => {
    await stageReactScaffold();
    await writeFile(
      "RULES.md",
      "# Project Rules\n\n## Protected Files\n\n- index.html\n- custom/extra.ts\n",
    );
    const result = await validate({
      projectId: "happy-3",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.missingScaffoldFiles).toContain("custom/extra.ts");
    }
  });

  it("accepts a compiled Vite app when a legacy baseline lacks tsconfig.node.json", async () => {
    await stageReactScaffold();
    await fsp.rm(path.join(tmpProjectDir, "tsconfig.node.json"));
    await writeFile("tsconfig.json", '{"compilerOptions":{"noEmit":true}}');

    const result = await validate({
      projectId: "legacy-react-without-node-config",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry).toBe("dist/index.html");
      expect(result.missingScaffoldFiles).toEqual(["tsconfig.node.json"]);
    }
  });

  it("falls back to the hardcoded scaffold list when RULES.md is missing", async () => {
    await stageReactScaffold({ withRules: false });
    // No RULES.md on disk. The pre-mutation guard owns deletion prevention;
    // post-build validation reports the drift but accepts working output.
    const result = await validate({
      projectId: "fallback-1",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.missingScaffoldFiles).toContain("RULES.md");
    }
  });

  it("falls back to the hardcoded scaffold list when RULES.md has no Protected Files section", async () => {
    await stageReactScaffold();
    // Overwrite RULES.md with a version that has no Protected Files section at all.
    await writeFile("RULES.md", "# Project Rules\n\n## Coding Standards\n\n- use arrow fns\n");
    // Now fall back to hardcoded list. All hardcoded-list files exist on disk, so validation passes.
    const result = await validate({
      projectId: "fallback-2",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
  });

  it("uses the cloned scaffold manifest as the output contract when present", async () => {
    await stageReactScaffold({ buildOutput: false });
    await writeFile(
      ".codebase/scaffold-manifest.json",
      JSON.stringify({
        scaffoldId: "scaffold-react",
        previewMode: "static",
        expectedEntry: "public/index.html",
        buildOutput: "public",
        entryFiles: ["index.html", "package.json"],
      }),
    );
    await writeFile(
      "public/index.html",
      '<script src="./assets/index-manifest.js"></script>',
    );
    await writeFile("public/assets/index-manifest.js", "console.log(1);");

    const result = await validate({
      projectId: "manifest-1",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.entry).toBe("public/index.html");
      expect(result.baseDir).toBe("public");
    }
  });
});

// ─── Scaffold-aware failure paths ─────────────────────────────────────

describe("validate() — scaffold-react failure paths", () => {
  it("returns reason:'build-error' when buildExitCode is non-zero", async () => {
    await stageReactScaffold();
    const result = await validate({
      projectId: "fail-1",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "error TS2322: Type 'string' is not assignable to type 'number'.",
      buildExitCode: 1,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("build-error");
      expect(result.buildLog).toContain("TS2322");
    }
  });

  it("does not let starter inventory override a successful build artifact", async () => {
    await stageReactScaffold();
    await fsp.rm(path.join(tmpProjectDir, "src/main.tsx"));
    const result = await validate({
      projectId: "fail-2",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.missingScaffoldFiles).toContain("src/main.tsx");
    }
  });

  it("returns reason:'no-output' when dist/index.html is missing after a successful build", async () => {
    await stageReactScaffold({ buildOutput: false });
    const result = await validate({
      projectId: "fail-3",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("no-output");
      expect(result.missing).toContain("dist/index.html");
    }
  });

  it("returns reason:'missing-entry' when dist/index.html references a script that doesn't exist", async () => {
    await stageReactScaffold();
    // Overwrite dist/index.html with a broken script reference
    await writeFile("dist/index.html", '<script src="./assets/ghost.js"></script>');
    const result = await validate({
      projectId: "fail-4",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("missing-entry");
      expect(result.missing?.some((f: string) => f.includes("ghost.js"))).toBe(true);
    }
  });

  it("returns reason:'missing-entry' when dist/index.html references a missing stylesheet", async () => {
    await stageReactScaffold();
    await writeFile(
      "dist/index.html",
      '<script src="./assets/index-abc.js"></script><link rel="stylesheet" href="./assets/ghost.css" />',
    );
    // dist/assets/index-abc.js exists (from stage), but ghost.css does not.
    const result = await validate({
      projectId: "fail-5",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("missing-entry");
      expect(result.missing?.some((f: string) => f.includes("ghost.css"))).toBe(true);
    }
  });

  it("returns reason:'missing-entry' when project scripts reference missing local audio assets", async () => {
    await stageReactScaffold();
    await writeFile(
      "src/App.tsx",
      "export const ambience = 'assets/missing-ambience.mp3'; export default () => null;",
    );

    const result = await validate({
      projectId: "fail-6",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("missing-entry");
      expect(result.missing).toContain("assets/missing-ambience.mp3");
    }
  });

  it("allows missing local image assets because preview serves default placeholders", async () => {
    await stageReactScaffold();
    await writeFile(
      "src/App.tsx",
      "export const hero = 'assets/missing-hero.webp'; export default () => null;",
    );

    const result = await validate({
      projectId: "placeholder-image",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
  });

  it("ignores minified library snippets that only look like asset paths", async () => {
    await stageReactScaffold();
    await writeFile(
      "src/App.tsx",
      "const code = ');break;case 3:case 4:r.mpeg||r.mp3,+s.y;r+=e'; export default () => null;",
    );
    await writeFile(
      "assets/vendor/leaflet.js",
      "var icons=['marker-icon-2x.png','marker-icon.png','marker-shadow.png'];",
    );

    const result = await validate({
      projectId: "minified-noise",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-react",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
  });

  it("returns reason:'build-error' when a static scaffold contains invalid browser JavaScript", async () => {
    await writeFile("index.html", '<script type="module" src="./src/main.js"></script>');
    await writeFile("package.json", '{"name":"x","type":"module"}');
    await writeFile("RULES.md", "# Project Rules\n\n## Protected Files\n\n- index.html\n");
    await writeFile("src/main.js", "export const broken = ;");

    const result = await validate({
      projectId: "syntax-static",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-vanilla",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("build-error");
      expect(result.hint).toContain("JavaScript syntax check failed");
      expect(result.buildLog).toContain("src/main.js");
    }
  });

  it("ignores invalid JavaScript archived under .codebase failed candidates", async () => {
    await writeFile("index.html", '<script type="module" src="./src/main.js"></script>');
    await writeFile("package.json", '{"name":"x","type":"module"}');
    await writeFile("RULES.md", "# Project Rules\n\n## Protected Files\n\n- index.html\n");
    await writeFile("src/main.js", "export const healthy = true;");
    await writeFile(
      ".codebase/failed-candidates/attempt-0/files/src/main.js",
      "export const archivedBroken = ;",
    );

    const result = await validate({
      projectId: "syntax-archive",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-vanilla",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
  });
});

// ─── scaffold-next proxyMode ──────────────────────────────────────────

describe("validate() — scaffold-next proxyMode", () => {
  async function stageNextScaffold() {
    await writeFile("next.config.ts", "export default {}");
    await writeFile("tsconfig.json", "{}");
    await writeFile("package.json", '{"name":"x","scripts":{"build":"next build"}}');
    await writeFile("app/layout.tsx", "export default () => null;");
    await writeFile("app/page.tsx", "export default () => null;");
    await writeFile(
      "RULES.md",
      "# Project Rules\n\n## Protected Files\n\n- next.config.ts\n- tsconfig.json\n- package.json\n- app/layout.tsx\n- app/page.tsx\n",
    );
  }

  it("returns ok:true with proxyMode:true for scaffold-next", async () => {
    await stageNextScaffold();
    const result = await validate({
      projectId: "next-1",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-next",
      buildLog: "",
      buildExitCode: 0,
      // proxy mode tests pass proxyPort; in real usage this comes from session.devServerPort
      proxyPort: 9100,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.proxyMode).toBe(true);
      if (result.proxyMode) {
        expect(result.proxyPort).toBe(9100);
      }
    }
  });

  it("reports missing Next inventory and leaves route validity to browser QA", async () => {
    await stageNextScaffold();
    await fsp.rm(path.join(tmpProjectDir, "app/layout.tsx"));
    const result = await validate({
      projectId: "next-2",
      projectPath: tmpProjectDir,
      scaffoldId: "scaffold-next",
      buildLog: "",
      buildExitCode: 0,
      proxyPort: 9100,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.missingScaffoldFiles).toContain("app/layout.tsx");
    }
  });
});

// ─── Legacy fallback path (no scaffoldId) ─────────────────────────────

describe("validate() — legacy fallback (no scaffoldId)", () => {
  it("accepts a 'built-frontend' project with dist/index.html via fallback", async () => {
    await writeFile("package.json", '{"scripts":{"build":"vite build"}}');
    await writeFile("dist/index.html", '<script src="./assets/x.js"></script>');
    await writeFile("dist/assets/x.js", "console.log(1);");
    const result = await validate({
      projectId: "legacy-1",
      projectPath: tmpProjectDir,
      projectType: "built-frontend",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok && !result.proxyMode) {
      expect(result.entry).toBe("dist/index.html");
      expect(result.baseDir).toBe("dist");
    }
  });

  it("returns reason:'no-output' when a legacy built-frontend project has no dist/", async () => {
    await writeFile("package.json", '{"scripts":{"build":"vite build"}}');
    await writeFile("src/App.tsx", "export default () => null;");
    const result = await validate({
      projectId: "legacy-2",
      projectPath: tmpProjectDir,
      projectType: "built-frontend",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("no-output");
    }
  });

  it("accepts a 'static' project with root index.html", async () => {
    await writeFile("index.html", "<html><body><h1>hi</h1></body></html>");
    const result = await validate({
      projectId: "legacy-3",
      projectPath: tmpProjectDir,
      projectType: "static",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(true);
    if (result.ok && !result.proxyMode) {
      expect(result.entry).toBe("index.html");
      expect(result.baseDir).toBe("");
    }
  });

  it("rejects a legacy static project with invalid referenced JavaScript", async () => {
    await writeFile("index.html", '<html><body><script type="module" src="./app.js"></script></body></html>');
    await writeFile("package.json", '{"type":"module"}');
    await writeFile("app.js", "export const bad = ;");

    const result = await validate({
      projectId: "legacy-static-syntax",
      projectPath: tmpProjectDir,
      projectType: "static",
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("build-error");
      expect(result.buildLog).toContain("app.js");
    }
  });
});

// ─── Unknown-project safety net ───────────────────────────────────────

describe("validate() — unknown project shape", () => {
  it("returns reason:'unknown' when neither scaffoldId nor projectType is provided", async () => {
    await writeFile("package.json", "{}");
    const result = await validate({
      projectId: "unknown-1",
      projectPath: tmpProjectDir,
      buildLog: "",
      buildExitCode: 0,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("unknown");
    }
  });
});

describe("serverSideValidate() — managed static preview", () => {
  it("fetches bundled files from the build-output HTTP root", async () => {
    await writeFile(
      "dist/index.html",
      '<link rel="stylesheet" href="/assets/app.css"><script src="/assets/app.js"></script>',
    );
    await writeFile("dist/assets/app.css", "body { color: black; }");
    await writeFile("dist/assets/app.js", "console.log('ready');");
    const requested: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      requested.push(String(url));
      return { ok: true, status: 200 };
    }));

    const result = await serverSideValidate(
      "react-1",
      tmpProjectDir,
      [],
      "built-frontend",
    );

    expect(result.errors).toEqual([]);
    expect(requested).toEqual(expect.arrayContaining([
      expect.stringMatching(/\/preview\/react-1\/index\.html$/),
      expect.stringMatching(/\/preview\/react-1\/assets\/app\.css$/),
      expect.stringMatching(/\/preview\/react-1\/assets\/app\.js$/),
    ]));
    expect(requested.some((url) => url.includes("/preview/react-1/dist/"))).toBe(false);
  });

  it("reports missing local assets even when the preview fallback returns 200", async () => {
    await writeFile(
      "index.html",
      '<link rel="stylesheet" href="/styles/game.css"><main>Game</main>',
    );
    await writeFile(
      "styles/game.css",
      '@font-face { font-family: "Orbitron"; src: url("../fonts/orbitron-variable.woff2"); }',
    );
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200 })));

    const result = await serverSideValidate(
      "static-1",
      tmpProjectDir,
      [],
      "static",
    );

    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: "missing-local-asset",
        file: "fonts/orbitron-variable.woff2",
      }),
    ]));
  });

  it("does not fetch encoded SVG fragment references as CSS assets", async () => {
    await writeFile(
      "dist/index.html",
      '<link rel="stylesheet" href="/assets/app.css"><main>Ready</main>',
    );
    await writeFile(
      "dist/assets/app.css",
      `.noise { background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence/%3E%3C/filter%3E%3Crect filter='url(%23n)'/%3E%3C/svg%3E"); }`,
    );
    const requested: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL) => {
      requested.push(String(url));
      return { ok: !String(url).endsWith("/%23n"), status: String(url).endsWith("/%23n") ? 400 : 200 };
    }));

    const result = await serverSideValidate(
      "vite-data-uri",
      tmpProjectDir,
      [],
      "built-frontend",
    );

    expect(result.errors).toEqual([]);
    expect(requested.some((url) => url.endsWith("/%23n"))).toBe(false);
  });
});
