import assert from "node:assert/strict";
import test from "node:test";

import { getResourceDefinitions } from "../src/resources.js";

function findResource(name, apiClient) {
  return getResourceDefinitions(apiClient).find((resource) => resource.name === name);
}

test("project file resource preserves nested paths and returns text content", async () => {
  const calls = [];
  const resource = findResource("codebase_project_file", {
    get: async (path) => {
      calls.push(path);
      return "export default function Page() {}";
    },
  });
  const uri = new URL("codebase://projects/project%20one/files/src/app/my%20page.tsx");

  const result = await resource.handler(uri, {
    id: "project one",
    path: "src/app/my page.tsx",
  });

  assert.deepEqual(calls, [
    "/api/v1/projects/project%20one/files/src/app/my%20page.tsx",
  ]);
  assert.deepEqual(result, {
    contents: [{
      uri: uri.toString(),
      mimeType: "text/plain",
      text: "export default function Page() {}",
    }],
  });
});

test("project tree resource reads the existing root file-list endpoint", async () => {
  const calls = [];
  const payload = { files: [{ name: "src", type: "directory" }] };
  const resource = findResource("codebase_project_tree", {
    get: async (path) => {
      calls.push(path);
      return payload;
    },
  });
  const uri = new URL("codebase://projects/proj-1/tree");

  const result = await resource.handler(uri, { id: "proj-1" });

  assert.deepEqual(calls, ["/api/v1/projects/proj-1/files"]);
  assert.equal(result.contents[0].uri, uri.toString());
  assert.equal(result.contents[0].mimeType, "application/json");
  assert.deepEqual(JSON.parse(result.contents[0].text), payload);
});

test("gallery snapshot resource reads the published-project endpoint", async () => {
  const calls = [];
  const payload = { project: { id: "gallery one", title: "Kanban" } };
  const resource = findResource("codebase_gallery_snapshot", {
    get: async (path) => {
      calls.push(path);
      return payload;
    },
  });
  const uri = new URL("codebase://gallery/gallery%20one/snapshot");

  const result = await resource.handler(uri, { id: "gallery one" });

  assert.deepEqual(calls, ["/api/v1/gallery/gallery%20one"]);
  assert.deepEqual(JSON.parse(result.contents[0].text), payload);
});

test("resource templates expose the documented Codebase URI schemes", () => {
  const resources = getResourceDefinitions({});
  const templates = resources.map((resource) => resource.template.uriTemplate.toString());

  assert.deepEqual(templates, [
    "codebase://projects/{id}/files/{+path}",
    "codebase://projects/{id}/tree",
    "codebase://gallery/{id}/snapshot",
  ]);
});
