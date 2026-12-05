import assert from "node:assert/strict";
import test from "node:test";

import { getToolDefinitions } from "../src/tools/index.js";

function findTool(name, apiClient) {
  return getToolDefinitions(apiClient).find((tool) => tool.name === name);
}

function parseResultPayload(result) {
  return JSON.parse(result.content[0].text);
}

test("codebase_start_build proxies prompt, model, and projectId to /api/v1/builds", async () => {
  const calls = [];
  const tool = findTool("codebase_start_build", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { sessionId: "sess-1", status: "building" };
    },
  });

  const result = await tool.handler({
    prompt: "Build a portfolio site",
    model: "gpt-5",
    projectId: "proj-1",
  });

  assert.deepEqual(calls, [{
    path: "/api/v1/builds",
    body: {
      prompt: "Build a portfolio site",
      model: "gpt-5",
      projectId: "proj-1",
    },
  }]);
  assert.deepEqual(parseResultPayload(result), { sessionId: "sess-1", status: "building" });
});

test("codebase_start_build forwards a Base scaffold and recipe only when given", async () => {
  const calls = [];
  const tool = findTool("codebase_start_build", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { sessionId: "sess-2", status: "building" };
    },
  });

  await tool.handler({ prompt: "A tip jar for my music", scaffold: "scaffold-base", recipe: "payments" });

  assert.deepEqual(calls[0].body, {
    prompt: "A tip jar for my music",
    model: undefined,
    projectId: undefined,
    scaffold: "scaffold-base",
    recipe: "payments",
  });
  assert.deepEqual(Object.keys(tool.config.inputSchema.shape).sort(), ["idempotencyKey", "model", "projectId", "prompt", "recipe", "scaffold"]);
  assert.equal(tool.config.inputSchema.shape.recipe.safeParse("finance").success, false);
});

test("codebase_start_build sends idempotencyKey as the Idempotency-Key header, not in the body", async () => {
  const calls = [];
  const tool = findTool("codebase_start_build", {
    post: async (path, body, options) => {
      calls.push({ path, body, options });
      return { sessionId: "sess-1", status: "building", workspaceUrl: "https://codebase.design/workspace/p1" };
    },
  });

  const result = await tool.handler({ prompt: "Build a portfolio site", idempotencyKey: "agent-req-1" });

  assert.deepEqual(calls, [{
    path: "/api/v1/builds",
    body: { prompt: "Build a portfolio site", model: undefined, projectId: undefined },
    options: { idempotencyKey: "agent-req-1" },
  }]);
  assert.match(result.content[1].text, /Open in Codebase: https:\/\/codebase\.design\/workspace\/p1/);
});

test("codebase_list_projects forwards pagination as query parameters", async () => {
  const calls = [];
  const tool = findTool("codebase_list_projects", {
    get: async (path) => {
      calls.push(path);
      return { projects: [], total: 0, limit: 25, offset: 50 };
    },
  });

  const result = await tool.handler({ limit: 25, offset: 50 });

  assert.deepEqual(calls, ["/api/v1/projects?limit=25&offset=50"]);
  assert.deepEqual(parseResultPayload(result), {
    projects: [],
    total: 0,
    limit: 25,
    offset: 50,
  });
});

test("codebase_get_project encodes the project ID", async () => {
  const calls = [];
  const tool = findTool("codebase_get_project", {
    get: async (path) => {
      calls.push(path);
      return { project: { id: "project one" } };
    },
  });

  await tool.handler({ projectId: "project one" });

  assert.deepEqual(calls, ["/api/v1/projects/project%20one"]);
});

test("codebase_create_project proxies prompt and model", async () => {
  const calls = [];
  const tool = findTool("codebase_create_project", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { projectId: "proj-1", status: "created" };
    },
  });

  const result = await tool.handler({
    prompt: "Build a project dashboard",
    model: "deepseek-v4-flash",
  });

  assert.deepEqual(calls, [{
    path: "/api/v1/projects",
    body: {
      prompt: "Build a project dashboard",
      model: "deepseek-v4-flash",
    },
  }]);
  assert.deepEqual(parseResultPayload(result), {
    projectId: "proj-1",
    status: "created",
  });
});

test("codebase_list_files forwards the requested directory", async () => {
  const calls = [];
  const tool = findTool("codebase_list_files", {
    get: async (path) => {
      calls.push(path);
      return { files: [] };
    },
  });

  await tool.handler({ projectId: "proj-1", path: "src/app" });

  assert.deepEqual(calls, ["/api/v1/projects/proj-1/files?path=src%2Fapp"]);
});

test("codebase_get_file encodes each file path segment without losing slashes", async () => {
  const calls = [];
  const tool = findTool("codebase_get_file", {
    get: async (path) => {
      calls.push(path);
      return "export default function Page() {}";
    },
  });

  const result = await tool.handler({
    projectId: "proj-1",
    path: "src/app/my page.tsx",
  });

  assert.deepEqual(calls, ["/api/v1/projects/proj-1/files/src/app/my%20page.tsx"]);
  assert.equal(parseResultPayload(result), "export default function Page() {}");
});

test("codebase_get_build_status reads the session status route", async () => {
  const calls = [];
  const tool = findTool("codebase_get_build_status", {
    get: async (path) => {
      calls.push(path);
      return { sessionId: "sess-1", status: "completed" };
    },
  });

  const result = await tool.handler({ sessionId: "sess-1" });

  assert.deepEqual(calls, ["/api/v1/builds/sess-1/status"]);
  assert.deepEqual(parseResultPayload(result), { sessionId: "sess-1", status: "completed" });
});

test("codebase_stop_build posts to the existing cancel route", async () => {
  const calls = [];
  const tool = findTool("codebase_stop_build", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { sessionId: "session one", status: "cancelled", stopped: true };
    },
  });

  const result = await tool.handler({ sessionId: "session one" });

  assert.deepEqual(calls, [{
    path: "/api/v1/builds/session%20one/cancel",
    body: {},
  }]);
  assert.deepEqual(parseResultPayload(result), {
    sessionId: "session one",
    status: "cancelled",
    stopped: true,
  });
});

test("codebase_deploy hands back the 202 building shape and says to poll", async () => {
  const accepted = { deployId: "cb-proj-1-1", provider: "codebase", status: "building", poll: "/api/v1/deploys/codebase/cb-proj-1-1" };
  const deploy = findTool("codebase_deploy", { post: async () => accepted });
  assert.deepEqual(parseResultPayload(await deploy.handler({ projectId: "proj-1", provider: "codebase" })), accepted);
  assert.match(deploy.config.description, /call codebase_get_deploy_status until it is ready or error/);

  const status = findTool("codebase_get_deploy_status", {
    get: async (path) => ({ path, deployId: "cb-proj-1-1", status: "building" }),
  });
  assert.match(status.config.description, /until status is "ready".*or "error"/);
  assert.deepEqual(parseResultPayload(await status.handler({ provider: "codebase", deployId: "cb-proj-1-1" })), {
    path: "/api/v1/deploys/codebase/cb-proj-1-1", deployId: "cb-proj-1-1", status: "building",
  });
});

test("codebase_deploy proxies provider, name, and target to /api/v1/deploys", async () => {
  const calls = [];
  const tool = findTool("codebase_deploy", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { deployId: "dep-1", provider: "codebase", status: "queued" };
    },
  });

  const result = await tool.handler({
    projectId: "proj-1",
    provider: "codebase",
    name: "staging",
    target: { branch: "main" },
  });

  assert.deepEqual(calls, [{
    path: "/api/v1/deploys",
    body: {
      projectId: "proj-1",
      provider: "codebase",
      name: "staging",
      target: { branch: "main" },
    },
  }]);
  assert.deepEqual(parseResultPayload(result), {
    deployId: "dep-1",
    provider: "codebase",
    status: "queued",
  });
});

test("platform catalog tools use their existing v1 endpoints", async () => {
  const calls = [];
  const apiClient = {
    get: async (path) => {
      calls.push(path);
      return { ok: true };
    },
  };

  await findTool("codebase_list_models", apiClient).handler({});
  await findTool("codebase_get_credits", apiClient).handler({});

  assert.deepEqual(calls, [
    "/api/v1/models",
    "/api/v1/credits/balance",
  ]);
});

test("codebase_get_usage forwards pagination", async () => {
  const calls = [];
  const tool = findTool("codebase_get_usage", {
    get: async (path) => {
      calls.push(path);
      return { usage: [], limit: 100, offset: 25 };
    },
  });

  await tool.handler({ limit: 100, offset: 25 });

  assert.deepEqual(calls, ["/api/v1/credits/usage?limit=100&offset=25"]);
});

test("codebase_list_gallery forwards browse filters", async () => {
  const calls = [];
  const tool = findTool("codebase_list_gallery", {
    get: async (path) => {
      calls.push(path);
      return { projects: [], nextCursor: null };
    },
  });

  await tool.handler({ limit: 20, sort: "popular", cursor: "next page" });

  assert.deepEqual(calls, [
    "/api/v1/gallery?limit=20&sort=popular&cursor=next+page",
  ]);
});

test("codebase_publish proxies gallery metadata", async () => {
  const calls = [];
  const tool = findTool("codebase_publish", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { success: true, slug: "glass-kanban" };
    },
  });

  await tool.handler({
    projectId: "proj-1",
    title: "Glass Kanban",
    description: "A polished project board",
    tags: ["nextjs", "kanban"],
  });

  assert.deepEqual(calls, [{
    path: "/api/v1/gallery/publish",
    body: {
      projectId: "proj-1",
      title: "Glass Kanban",
      description: "A polished project board",
      tags: ["nextjs", "kanban"],
    },
  }]);
});

test("codebase_list_deploys reads the project's deploy history", async () => {
  const calls = [];
  const tool = findTool("codebase_list_deploys", {
    get: async (path) => {
      calls.push(path);
      return { deploys: [{ deployId: "cb-1", live: true }] };
    },
  });

  const result = await tool.handler({ projectId: "proj 1", limit: 5 });

  assert.deepEqual(calls, ["/api/v1/projects/proj%201/deploys?limit=5"]);
  assert.deepEqual(parseResultPayload(result), { deploys: [{ deployId: "cb-1", live: true }] });
});

test("codebase_rollback_deploy posts to the deploy's rollback route", async () => {
  const calls = [];
  const tool = findTool("codebase_rollback_deploy", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { deployId: "cb-2", rolledBackFrom: "cb-1" };
    },
  });

  await tool.handler({ deployId: "cb-1" });

  assert.deepEqual(calls, [{ path: "/api/v1/deploys/cb-1/rollback", body: {} }]);
});

test("codebase_unpublish_site takes the hosted site offline, not the gallery listing", async () => {
  const calls = [];
  const tool = findTool("codebase_unpublish_site", {
    delete: async (path) => {
      calls.push(path);
      return { projectId: "proj-1", unpublished: true };
    },
  });

  await tool.handler({ projectId: "proj-1" });

  assert.deepEqual(calls, ["/api/v1/projects/proj-1/site"]);
  assert.match(tool.config.description, /hosted site/i);
});

test("gallery publish tools say they only change the gallery", () => {
  for (const name of ["codebase_publish", "codebase_unpublish"]) {
    const tool = findTool(name, {});
    assert.match(tool.config.description, /gallery/i, name);
    assert.match(tool.config.description, /not .*host/i, name);
  }
});

test("codebase_unpublish proxies the owned project ID", async () => {
  const calls = [];
  const tool = findTool("codebase_unpublish", {
    post: async (path, body) => {
      calls.push({ path, body });
      return { success: true };
    },
  });

  await tool.handler({ projectId: "proj-1" });

  assert.deepEqual(calls, [{
    path: "/api/v1/gallery/unpublish",
    body: { projectId: "proj-1" },
  }]);
});

test("codebase_whoami returns a tool error result when the API call fails", async () => {
  const tool = findTool("codebase_whoami", {
    get: async () => {
      throw new Error("missing CODEBASE_ACCESS_TOKEN or CODEBASE_API_KEY");
    },
  });

  const result = await tool.handler({});

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /missing CODEBASE_ACCESS_TOKEN or CODEBASE_API_KEY/);
});
