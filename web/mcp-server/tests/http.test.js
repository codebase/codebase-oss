import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

import { loadConfig } from "../src/config.js";
import { getRequestCredentials, runHttpServer } from "../src/http.js";

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve(server.address());
    });
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
}

test("loadConfig validates HTTP transport settings", () => {
  const config = loadConfig({
    CODEBASE_BASE_URL: "https://api.codebase.design/",
    CODEBASE_MCP_TRANSPORT: "HTTP",
    CODEBASE_MCP_HOST: "0.0.0.0",
    CODEBASE_MCP_PORT: "4310",
  });

  assert.equal(config.baseUrl, "https://api.codebase.design");
  assert.equal(config.transport, "http");
  assert.equal(config.httpHost, "0.0.0.0");
  assert.equal(config.httpPort, 4310);
  assert.throws(
    () => loadConfig({ CODEBASE_MCP_TRANSPORT: "sse" }),
    /must be either 'stdio' or 'http'/,
  );
});

test("HTTP request credentials support API keys without process-level fallback", () => {
  assert.deepEqual(getRequestCredentials({
    "x-api-key": "cb_live_request_key",
  }), {
    accessToken: null,
    apiKey: "cb_live_request_key",
  });
});

test("Streamable HTTP forwards request-scoped bearer auth to the API", async () => {
  const apiCalls = [];
  const apiServer = createServer((request, response) => {
    apiCalls.push({
      method: request.method,
      url: request.url,
      authorization: request.headers.authorization,
      apiKey: request.headers["x-api-key"],
    });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ userId: "user-1" }));
  });
  const apiAddress = await listen(apiServer);

  const httpRuntime = await runHttpServer({
    config: {
      baseUrl: `http://127.0.0.1:${apiAddress.port}`,
      httpHost: "127.0.0.1",
      httpPort: 0,
      transport: "http",
    },
  });

  const transport = new StreamableHTTPClientTransport(new URL(httpRuntime.url), {
    requestInit: {
      headers: {
        authorization: "Bearer request-token",
      },
    },
  });
  const client = new Client({ name: "codebase-http-test", version: "0.1.0" });

  try {
    await client.connect(transport);
    const result = await client.callTool({
      name: "codebase_whoami",
      arguments: {},
    });

    assert.deepEqual(JSON.parse(result.content[0].text), { userId: "user-1" });
    assert.deepEqual(apiCalls, [{
      method: "GET",
      url: "/api/v1/whoami",
      authorization: "Bearer request-token",
      apiKey: undefined,
    }]);
  } finally {
    await transport.close();
    await close(httpRuntime.server);
    await close(apiServer);
  }
});

test("Streamable HTTP exposes health and rejects unauthenticated MCP requests", async () => {
  const httpRuntime = await runHttpServer({
    config: {
      baseUrl: "http://127.0.0.1:3001",
      httpHost: "127.0.0.1",
      httpPort: 0,
      transport: "http",
    },
  });

  try {
    const health = await fetch(httpRuntime.url.replace("/mcp", "/health"));
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), {
      ok: true,
      transport: "streamable-http",
    });

    const unauthorized = await fetch(httpRuntime.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {},
      }),
    });

    assert.equal(unauthorized.status, 401);
    assert.equal(unauthorized.headers.get("www-authenticate"), "Bearer");
  } finally {
    await close(httpRuntime.server);
  }
});
