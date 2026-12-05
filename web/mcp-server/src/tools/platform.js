import { wrapTool } from "../result.js";

export function getPlatformToolDefinitions(apiClient, { z }) {
  return [
    {
      name: "codebase_health",
      config: {
        description: "Read aggregate Codebase platform health and dependency checks.",
        inputSchema: z.object({}),
      },
      handler: wrapTool(async () => apiClient.get("/api/v1/health")),
    },
    {
      name: "codebase_whoami",
      config: {
        description: "Inspect the current authenticated Codebase identity and granted scopes.",
        inputSchema: z.object({}),
      },
      handler: wrapTool(async () => apiClient.get("/api/v1/whoami")),
    },
    {
      name: "codebase_list_models",
      config: {
        description: "List available Codebase models, providers, and the current default model.",
        inputSchema: z.object({}),
      },
      handler: wrapTool(async () => apiClient.get("/api/v1/models")),
    },
    {
      name: "codebase_get_credits",
      config: {
        description: "Read the current Codebase credit balance.",
        inputSchema: z.object({}),
      },
      handler: wrapTool(async () => apiClient.get("/api/v1/credits/balance")),
    },
    {
      name: "codebase_get_usage",
      config: {
        description: "Read paginated credit usage history for the current identity.",
        inputSchema: z.object({
          limit: z.number().int().positive().max(200).optional(),
          offset: z.number().int().nonnegative().optional(),
        }),
      },
      handler: wrapTool(async ({ limit, offset }) => {
        const query = new URLSearchParams();
        if (limit !== undefined) query.set("limit", String(limit));
        if (offset !== undefined) query.set("offset", String(offset));
        const suffix = query.size > 0 ? `?${query}` : "";
        return apiClient.get(`/api/v1/credits/usage${suffix}`);
      }),
    },
  ];
}
