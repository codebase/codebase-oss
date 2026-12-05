import { wrapTool } from "../result.js";

export function getDeployToolDefinitions(apiClient, { z }) {
  const providerSchema = z.enum(["vercel", "netlify", "codebase", "digitalocean", "github-pages"]);

  return [
    {
      name: "codebase_deploy",
      config: {
        description: "Start a deployment for a built Codebase project. provider \"codebase\" publishes the hosted site at <projectId>.codebase.guru: it answers at once with { deployId, status: \"building\", poll } and builds in the background (a minute or two), so call codebase_get_deploy_status until it is ready or error. The deployId also works with codebase_rollback_deploy.",
        inputSchema: z.object({
          projectId: z.string().min(1),
          provider: providerSchema,
          name: z.string().optional(),
          target: z.record(z.string(), z.unknown()).optional(),
        }),
      },
      handler: wrapTool(async ({ projectId, provider, name, target }) => apiClient.post("/api/v1/deploys", {
        projectId,
        provider,
        name,
        target,
      })),
    },
    {
      name: "codebase_get_deploy_status",
      config: {
        description: "Poll the current status for an existing deployment. Call it every few seconds after codebase_deploy until status is \"ready\" (url is the live site) or \"error\" (code, such as BUILD_FAILED, LAUNCH_CHECKS_FAILED or interrupted, and a readable message); \"building\" means keep polling.",
        inputSchema: z.object({
          provider: providerSchema,
          deployId: z.string().min(1),
        }),
      },
      handler: wrapTool(async ({ provider, deployId }) => apiClient.get(
        `/api/v1/deploys/${encodeURIComponent(provider)}/${encodeURIComponent(deployId)}`,
      )),
    },
    {
      name: "codebase_list_deploys",
      config: {
        description: "List a project's deployments, newest first. The Codebase-hosted deploy the site serves right now has live: true.",
        inputSchema: z.object({
          projectId: z.string().min(1),
          limit: z.number().int().min(1).max(50).optional(),
        }),
      },
      handler: wrapTool(async ({ projectId, limit }) => apiClient.get(
        `/api/v1/projects/${encodeURIComponent(projectId)}/deploys${limit ? `?limit=${limit}` : ""}`,
      )),
    },
    {
      name: "codebase_rollback_deploy",
      config: {
        description: "Roll the project's Codebase-hosted site back to an earlier ready Codebase deploy (the live one and the last ten are kept). Records the rollback as a new deploy.",
        inputSchema: z.object({
          deployId: z.string().min(1),
        }),
      },
      handler: wrapTool(async ({ deployId }) => apiClient.post(
        `/api/v1/deploys/${encodeURIComponent(deployId)}/rollback`,
        {},
      )),
    },
    {
      name: "codebase_unpublish_site",
      config: {
        description: "Take a project's Codebase-hosted site offline (its address answers 404). Deploy files are kept, so codebase_rollback_deploy or a new deploy brings it back. Does not change the gallery listing.",
        inputSchema: z.object({
          projectId: z.string().min(1),
        }),
      },
      handler: wrapTool(async ({ projectId }) => apiClient.delete(
        `/api/v1/projects/${encodeURIComponent(projectId)}/site`,
      )),
    },
  ];
}
