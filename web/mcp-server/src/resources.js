import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { defineResourceDefinitions } from "./resourceCatalog.js";

export function getResourceDefinitions(apiClient) {
  return defineResourceDefinitions(apiClient, { ResourceTemplate });
}
