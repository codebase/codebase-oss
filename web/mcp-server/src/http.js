import { createServer as createNodeServer } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

import { createApiClient } from "./client.js";
import { createMcpServer } from "./server.js";

function sendJson(response, status, payload, headers = {}) {
  response.writeHead(status, {
    "content-type": "application/json",
    ...headers,
  });
  response.end(JSON.stringify(payload));
}

function sendProtocolError(response, status, code, message, headers) {
  sendJson(response, status, {
    jsonrpc: "2.0",
    error: { code, message },
    id: null,
  }, headers);
}

function getHeader(headers, name) {
  const value = headers[name];
  if (Array.isArray(value)) return value[0]?.trim() || null;
  return typeof value === "string" ? value.trim() || null : null;
}

export function getRequestCredentials(headers) {
  const authorization = getHeader(headers, "authorization");
  const bearerMatch = authorization?.match(/^Bearer\s+(.+)$/i);
  const accessToken = bearerMatch?.[1]?.trim() || null;
  const apiKey = getHeader(headers, "x-api-key");

  return { accessToken, apiKey };
}

export function createHttpRequestHandler({
  baseUrl,
  apiClientFactory = createApiClient,
  mcpServerFactory = createMcpServer,
  transportFactory = () => new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    maxRequestBodySize: 1024 * 1024,
  }),
}) {
  return async function handleHttpRequest(request, response) {
    const pathname = new URL(request.url || "/", "http://localhost").pathname;

    if (request.method === "GET" && pathname === "/health") {
      sendJson(response, 200, { ok: true, transport: "streamable-http" });
      return;
    }

    if (pathname !== "/mcp") {
      sendProtocolError(response, 404, -32004, "Not found");
      return;
    }

    if (request.method !== "POST") {
      sendProtocolError(response, 405, -32000, "Method not allowed", {
        allow: "POST",
      });
      return;
    }

    const credentials = getRequestCredentials(request.headers);
    if (!credentials.accessToken && !credentials.apiKey) {
      sendProtocolError(response, 401, -32001, "Bearer token or X-API-Key required", {
        "www-authenticate": "Bearer",
      });
      return;
    }

    const apiClient = apiClientFactory({ baseUrl, ...credentials });
    const mcpServer = mcpServerFactory({ apiClient });
    const transport = transportFactory();
    let closed = false;

    const closeRequest = async () => {
      if (closed) return;
      closed = true;
      await Promise.allSettled([
        transport.close(),
        mcpServer.close(),
      ]);
    };

    response.once("close", () => {
      void closeRequest();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(request, response);
    } catch (error) {
      await closeRequest();
      if (!response.headersSent) {
        sendProtocolError(response, 500, -32603, "Internal server error");
      } else {
        response.destroy(error);
      }
    }
  };
}

export async function runHttpServer({ config }) {
  const requestHandler = createHttpRequestHandler({ baseUrl: config.baseUrl });
  const server = createNodeServer(requestHandler);

  await new Promise((resolve, reject) => {
    const handleError = (error) => reject(error);
    server.once("error", handleError);
    server.listen(config.httpPort, config.httpHost, () => {
      server.off("error", handleError);
      resolve();
    });
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : config.httpPort;

  return {
    config,
    server,
    url: `http://${config.httpHost}:${port}/mcp`,
  };
}
