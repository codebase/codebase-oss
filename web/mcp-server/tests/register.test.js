import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";

import { registerCodebaseTools } from "../src/register.js";
import { getToolDefinitions } from "../src/tools/index.js";

// The hosted endpoint in web/backend imports these files by relative path
// and resolves packages from its own node_modules, so none of them may
// import a package themselves.
const SHARED_FILES = [
  "../src/register.js",
  "../src/resourceCatalog.js",
  "../src/result.js",
  "../src/client.js",
  "../src/tools/catalog.js",
  "../src/tools/builds.js",
  "../src/tools/deploys.js",
  "../src/tools/gallery.js",
  "../src/tools/platform.js",
  "../src/tools/projects.js",
];

test("shared tool files import only relative modules", () => {
  for (const file of SHARED_FILES) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const specifiers = [...source.matchAll(/^\s*import\s[^;]*?from\s+"([^"]+)"/gm)].map((match) => match[1]);
    for (const specifier of specifiers) {
      assert.ok(specifier.startsWith("./") || specifier.startsWith("../"), `${file} imports ${specifier}`);
    }
  }
});

test("registerCodebaseTools registers every tool and resource", () => {
  const registered = { tools: [], resources: [] };
  const server = {
    registerTool: (name) => registered.tools.push(name),
    registerResource: (name) => registered.resources.push(name),
  };

  const returned = registerCodebaseTools(server, {}, { z, ResourceTemplate });

  assert.equal(returned, server);
  assert.deepEqual(registered.tools, getToolDefinitions({}).map((tool) => tool.name));
  assert.deepEqual(registered.resources, [
    "codebase_project_file",
    "codebase_project_tree",
    "codebase_gallery_snapshot",
  ]);
});

test("registerCodebaseTools accepts a real McpServer", () => {
  const server = new McpServer({ name: "codebase", version: "0.0.0" });
  assert.doesNotThrow(() => registerCodebaseTools(server, {}, { z, ResourceTemplate }));
});
