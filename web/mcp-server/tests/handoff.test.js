import assert from "node:assert/strict";
import test from "node:test";

import { getToolDefinitions } from "../src/tools/index.js";

function findTool(name, apiClient) {
  return getToolDefinitions(apiClient).find((tool) => tool.name === name);
}

function parseResultPayload(result) {
  return JSON.parse(result.content[0].text);
}

const HANDOFF = {
  previewUrl: "https://p-proj1.codebase.tools/preview/proj1/?pt=123.abc",
  previewExpiresAt: Date.UTC(2026, 8, 28, 12, 15),
  workspaceUrl: "https://codebase.design/workspace/proj1",
  sourceUrl: "https://codebase.design/api/v1/projects/proj1/export",
  failure: null,
};

test("codebase_get_build_status adds a handoff note with the preview, workspace and source links", async () => {
  const tool = findTool("codebase_get_build_status", {
    get: async () => ({ sessionId: "sess-1", status: "completed", projectId: "proj1", ...HANDOFF }),
  });

  const result = await tool.handler({ sessionId: "sess-1" });

  assert.equal(parseResultPayload(result).previewUrl, HANDOFF.previewUrl);
  const note = result.content[1].text;
  assert.match(note, /Preview: https:\/\/p-proj1\.codebase\.tools\/preview\/proj1\/\?pt=123\.abc/);
  assert.match(note, /expires 2026-09-28T12:15:00\.000Z/);
  assert.match(note, /Open in Codebase: https:\/\/codebase\.design\/workspace\/proj1/);
  assert.match(note, /Source zip: https:\/\/codebase\.design\/api\/v1\/projects\/proj1\/export/);
});

test("codebase_get_build_status explains a failure and whether to retry", async () => {
  const tool = findTool("codebase_get_build_status", {
    get: async () => ({
      sessionId: "sess-1",
      status: "failed",
      ...HANDOFF,
      previewUrl: null,
      previewExpiresAt: null,
      failure: { code: "credit_limit", message: "The account does not have enough credits.", retryable: false },
    }),
  });

  const note = (await tool.handler({ sessionId: "sess-1" })).content[1].text;

  assert.match(note, /Build did not succeed \(credit_limit\): The account does not have enough credits\./);
  assert.match(note, /needs the account owner/);
  assert.doesNotMatch(note, /Preview/);
});

test("codebase_get_build_status adds no note when the API returned no handoff fields", async () => {
  const tool = findTool("codebase_get_build_status", {
    get: async () => ({ sessionId: "sess-1", status: "building" }),
  });

  const result = await tool.handler({ sessionId: "sess-1" });
  assert.equal(result.content.length, 1);
});

test("codebase_get_build_preview starts the preview and surfaces its authorized link", async () => {
  const calls = [];
  const tool = findTool("codebase_get_build_preview", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { ok: true, status: "ready", previewPath: "/preview/proj1", ...HANDOFF };
    },
  });

  const result = await tool.handler({ sessionId: "sess 1" });

  assert.deepEqual(calls, [{ path: "/api/v1/builds/sess%201/preview", body: {} }]);
  assert.match(result.content[1].text, /Preview: https:\/\/p-proj1/);
});

test("codebase_get_project surfaces the handoff links too", async () => {
  const tool = findTool("codebase_get_project", {
    get: async () => ({ project: { id: "proj1" }, ...HANDOFF }),
  });

  const result = await tool.handler({ projectId: "proj1" });
  assert.match(result.content[1].text, /Open in Codebase: /);
});

test("codebase_get_build_status relays the completion summary as what was built", async () => {
  const tool = findTool("codebase_get_build_status", {
    get: async () => ({
      sessionId: "sess-1",
      status: "completed",
      ...HANDOFF,
      summary: "Built a habit tracker with streaks and a weekly chart.",
    }),
  });

  const note = (await tool.handler({ sessionId: "sess-1" })).content[1].text;

  assert.match(note, /^Built: Built a habit tracker with streaks and a weekly chart\./);
});

test("the preview note says it is a browser link", async () => {
  const tool = findTool("codebase_get_build_status", {
    get: async () => ({ sessionId: "sess-1", status: "completed", ...HANDOFF }),
  });

  const note = (await tool.handler({ sessionId: "sess-1" })).content[1].text;

  assert.match(note, /Preview: https:\/\/p-proj1\S+ \(a browser link/);
  assert.match(note, /keep cookies across the redirect/);
});

test("the status tool description mentions the completion summary", () => {
  const status = getToolDefinitions({}).find((tool) => tool.name === "codebase_get_build_status");
  assert.match(status.config.description, /summary/);
});

test("build tool descriptions tell the agent what to hand its human", () => {
  const tools = getToolDefinitions({});
  const status = tools.find((tool) => tool.name === "codebase_get_build_status");
  assert.match(status.config.description, /previewUrl/);
  assert.match(status.config.description, /failure/);
});
