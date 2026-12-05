import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import * as z from "zod/v4";
import { registerCodebaseTools } from "./register.js";

export function createMcpServer({ apiClient, name = "codebase", version = "0.1.0" }) {
  const server = new McpServer(
    { name, version },
    { capabilities: { logging: {} }, maxToolInputElements: 10_000 },
  );

  return registerCodebaseTools(server, apiClient, { z, ResourceTemplate });
}
