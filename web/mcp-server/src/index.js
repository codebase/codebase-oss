import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createApiClient } from "./client.js";
import { loadConfig } from "./config.js";
import { runHttpServer } from "./http.js";
import { createMcpServer } from "./server.js";

export async function runCli({ env = process.env } = {}) {
  const config = loadConfig(env);
  if (config.transport === "http") {
    return runHttpServer({ config });
  }

  const apiClient = createApiClient(config);
  const server = createMcpServer({ apiClient });
  const transport = new StdioServerTransport();

  await server.connect(transport);

  return { config, server, transport };
}

export { createHttpRequestHandler, getRequestCredentials, runHttpServer } from "./http.js";
