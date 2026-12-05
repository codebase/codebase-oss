import { defineResourceDefinitions } from "./resourceCatalog.js";
import { defineToolDefinitions } from "./tools/catalog.js";

/**
 * Register every Codebase tool and resource on an McpServer. The local
 * package and the hosted endpoint (web/backend/routes/mcp.js) both call this,
 * each passing its own zod and SDK ResourceTemplate, so the two can never
 * drift apart.
 */
export function registerCodebaseTools(server, apiClient, { z, ResourceTemplate }) {
  for (const definition of defineToolDefinitions(apiClient, { z })) {
    server.registerTool(definition.name, definition.config, definition.handler);
  }

  for (const definition of defineResourceDefinitions(apiClient, { ResourceTemplate })) {
    server.registerResource(
      definition.name,
      definition.template,
      definition.config,
      definition.handler,
    );
  }

  return server;
}
