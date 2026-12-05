/**
 * rulesParser — unit tests
 *
 * Parses the ## Protected Files section of a RULES.md markdown file
 * into an array of path strings. The validator-as-gate reads this list
 * on every build to check that the AI hasn't rewritten the scaffold's
 * structural files.
 *
 * Reference: .settings/features/feature-workspace-validatorAsAGate.md — Validator logic
 */
import { describe, it, expect } from "vitest";
import { parseProtectedFiles } from "../lib/rulesParser.js";

describe("parseProtectedFiles", () => {
  it("extracts files from a well-formed ## Protected Files section", () => {
    const md = `# Project Rules

## Protected Files

- index.html
- vite.config.ts
- package.json

## Coding Standards

- Use arrow functions.
`;
    expect(parseProtectedFiles(md)).toEqual([
      "index.html",
      "vite.config.ts",
      "package.json",
    ]);
  });

  it("handles both - and * bullet markers", () => {
    const md = `## Protected Files

- a.ts
* b.ts
- c.ts
`;
    expect(parseProtectedFiles(md)).toEqual(["a.ts", "b.ts", "c.ts"]);
  });

  it("strips inline HTML comments from bullet lines", () => {
    const md = `## Protected Files

- index.html <!-- do not edit -->
- package.json
- vite.config.ts  <!-- entry config -->
`;
    expect(parseProtectedFiles(md)).toEqual([
      "index.html",
      "package.json",
      "vite.config.ts",
    ]);
  });

  it("returns null when the Protected Files section is absent", () => {
    const md = `# Project Rules

## Coding Standards

- use arrow functions
`;
    expect(parseProtectedFiles(md)).toBeNull();
  });

  it("returns null when the section exists but has no bullet items", () => {
    const md = `## Protected Files


## Things to Avoid

- something
`;
    expect(parseProtectedFiles(md)).toBeNull();
  });

  it("stops at the next ## heading (does not bleed into other sections)", () => {
    const md = `## Protected Files

- a.ts
- b.ts

## Things to Avoid

- c.ts
- d.ts
`;
    expect(parseProtectedFiles(md)).toEqual(["a.ts", "b.ts"]);
  });

  it("ignores prose lines that are not bullet items", () => {
    const md = `## Protected Files

These files are structural to the build. Do not rewrite them.

- index.html
- vite.config.ts

You may modify them additively (dependencies, paths) but do not
regenerate them from scratch.

- package.json

## Coding Standards
`;
    expect(parseProtectedFiles(md)).toEqual([
      "index.html",
      "vite.config.ts",
      "package.json",
    ]);
  });

  it("ignores prose bullets in scaffold contracts", () => {
    const md = `## Scaffold Invariants

- The project entry is \`index.html\` at the project root.
- No bundler. No transpile. No \`npm install\`.
- \`package.json\`
`;

    expect(parseProtectedFiles(md)).toEqual(["package.json"]);
  });

  it("handles nested path segments (subdirectories and dotted filenames)", () => {
    const md = `## Protected Files

- src/main.tsx
- app/(app)/layout.tsx
- apps/www/next.config.mjs
- tsconfig.node.json
`;
    expect(parseProtectedFiles(md)).toEqual([
      "src/main.tsx",
      "app/(app)/layout.tsx",
      "apps/www/next.config.mjs",
      "tsconfig.node.json",
    ]);
  });

  it("returns null for an empty string", () => {
    expect(parseProtectedFiles("")).toBeNull();
  });

  it("returns null for content that is not Markdown", () => {
    expect(parseProtectedFiles("just some random text with no headings")).toBeNull();
  });

  it("ends parsing at end of file if no trailing heading", () => {
    // Real RULES.md files end with the last section and no trailing heading.
    const md = `## Protected Files

- index.html
- package.json
`;
    expect(parseProtectedFiles(md)).toEqual(["index.html", "package.json"]);
  });

  it("is case-sensitive on the heading (matches 'Protected Files' exactly)", () => {
    const md = `## protected files

- a.ts
`;
    expect(parseProtectedFiles(md)).toBeNull();
  });

  it("trims whitespace around paths", () => {
    const md = `## Protected Files

-    index.html
-  package.json
- 	vite.config.ts
`;
    expect(parseProtectedFiles(md)).toEqual([
      "index.html",
      "package.json",
      "vite.config.ts",
    ]);
  });

  it("the real RULES.md for scaffold-react parses correctly", () => {
    // Matches what we committed to web/scaffolding/scaffold-react/RULES.md.
    // New scaffolds use the `## Scaffold Invariants` heading; legacy files
    // in existing user projects still use `## Protected Files` and are
    // covered by the back-compat test below.
    const md = `# Project Rules

<!-- Define coding standards and constraints the AI should follow. -->
<!-- The agent reads this on every build alongside AGENTS.md. -->

## Scaffold Invariants

The validator checks that these files **exist on disk** after every build.
It does NOT check their contents — you are free to edit any of them,
including \`src/App.tsx\` and \`src/main.tsx\`. The check exists so you don't
accidentally delete the scaffold's wiring.

\`RULES.md\` is always enforced by the validator, even if you remove the
line for it below.

- index.html
- vite.config.ts
- tsconfig.json
- tsconfig.node.json
- package.json
- src/main.tsx
- src/App.tsx

## Coding Standards


## Things to Avoid


## Patterns to Follow
`;
    expect(parseProtectedFiles(md)).toEqual([
      "index.html",
      "vite.config.ts",
      "tsconfig.json",
      "tsconfig.node.json",
      "package.json",
      "src/main.tsx",
      "src/App.tsx",
    ]);
  });

  it("accepts the legacy `## Protected Files` heading for back-compat", () => {
    // Per-project RULES.md files created before the Scaffold Invariants
    // rename still use the old heading. The parser matches both.
    const md = `## Protected Files

- index.html
- package.json
`;
    expect(parseProtectedFiles(md)).toEqual(["index.html", "package.json"]);
  });
});
