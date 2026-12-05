import assert from "node:assert/strict";
import test from "node:test";

import { ApiError, createApiClient } from "../src/client.js";

test("createApiClient uses bearer auth when an access token is configured", async () => {
  const originalFetch = global.fetch;
  const seen = [];
  global.fetch = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
      status: 200,
    });
  };

  try {
    const client = createApiClient({
      baseUrl: "https://api.codebase.design",
      apiKey: "cb_live_key",
      accessToken: "oauth-token",
    });
    const payload = await client.post("/api/v1/builds", { prompt: "Build a todo app" });

    assert.deepEqual(payload, { ok: true });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://api.codebase.design/api/v1/builds");
    assert.equal(seen[0].init.headers.authorization, "Bearer oauth-token");
    assert.equal(seen[0].init.headers["x-api-key"], undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test("createApiClient falls back to X-API-Key auth", async () => {
  const originalFetch = global.fetch;
  let headers;
  global.fetch = async (_url, init) => {
    headers = init.headers;
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
      status: 200,
    });
  };

  try {
    const client = createApiClient({
      baseUrl: "http://127.0.0.1:3001",
      apiKey: "cb_live_key",
    });
    await client.get("/api/v1/whoami");

    assert.equal(headers["x-api-key"], "cb_live_key");
    assert.equal(headers.authorization, undefined);
  } finally {
    global.fetch = originalFetch;
  }
});

test("createApiClient throws ApiError with route context on non-2xx responses", async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ error: "missing scope" }), {
    headers: { "content-type": "application/json" },
    status: 403,
  });

  try {
    const client = createApiClient({ baseUrl: "http://127.0.0.1:3001" });
    await assert.rejects(
      () => client.get("/api/v1/whoami"),
      (error) => {
        assert.ok(error instanceof ApiError);
        assert.equal(error.method, "GET");
        assert.equal(error.path, "/api/v1/whoami");
        assert.equal(error.status, 403);
        assert.equal(error.message, "missing scope");
        return true;
      },
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test("createApiClient refuses paths that leave /api/v1 without calling fetch", async () => {
  const originalFetch = global.fetch;
  let calls = 0;
  global.fetch = async () => {
    calls += 1;
    return new Response("{}", { headers: { "content-type": "application/json" } });
  };

  try {
    const client = createApiClient({ baseUrl: "http://127.0.0.1:3001", apiKey: "cb_live_key" });
    for (const path of [
      "/api/v1/projects/../../../health/deployment-drain",
      "/api/v1/projects/./x",
      "/health/deployment-drain",
      "//evil.example/api/v1/whoami",
      "https://evil.example/api/v1/whoami",
    ]) {
      await assert.rejects(() => client.get(path), /outside \/api\/v1/, path);
    }
    assert.equal(calls, 0);
  } finally {
    global.fetch = originalFetch;
  }
});

test("createApiClient sends configured headers and a per-request Idempotency-Key", async () => {
  const originalFetch = global.fetch;
  const seen = [];
  global.fetch = async (_url, init) => {
    seen.push(init.headers);
    return new Response(JSON.stringify({ ok: true }), {
      headers: { "content-type": "application/json" },
      status: 202,
    });
  };

  try {
    const client = createApiClient({
      baseUrl: "http://127.0.0.1:3001",
      apiKey: "cb_live_key",
      headers: { "x-forwarded-for": "203.0.113.9" },
    });
    await client.post("/api/v1/builds", { prompt: "Build" }, { idempotencyKey: "agent-req-1" });
    await client.post("/api/v1/builds", { prompt: "Build" });

    assert.equal(seen[0]["x-forwarded-for"], "203.0.113.9");
    assert.equal(seen[0]["idempotency-key"], "agent-req-1");
    assert.equal(seen[0]["x-api-key"], "cb_live_key");
    assert.equal(seen[1]["idempotency-key"], undefined);
  } finally {
    global.fetch = originalFetch;
  }
});
