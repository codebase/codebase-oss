import { wrapHandoffTool, wrapTool } from "../result.js";

function projectPath(projectId, suffix = "") {
  return `/api/v1/projects/${encodeURIComponent(projectId)}${suffix}`;
}

function encodeFilePath(filePath) {
  return filePath
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

export function getProjectToolDefinitions(apiClient, { z }) {
  return [
    {
      name: "codebase_list_projects",
      config: {
        description: "List projects owned by the current Codebase identity.",
        inputSchema: z.object({
          limit: z.number().int().positive().max(100).optional(),
          offset: z.number().int().nonnegative().optional(),
        }),
      },
      handler: wrapTool(async ({ limit, offset }) => {
        const query = new URLSearchParams();
        if (limit !== undefined) query.set("limit", String(limit));
        if (offset !== undefined) query.set("offset", String(offset));
        const suffix = query.size > 0 ? `?${query}` : "";
        return apiClient.get(`/api/v1/projects${suffix}`);
      }),
    },
    {
      name: "codebase_get_project",
      config: {
        description: "Get details for a Codebase project, with previewUrl, workspaceUrl, sourceUrl and the "
          + "last build's failure to hand to your human.",
        inputSchema: z.object({
          projectId: z.string().min(1),
        }),
      },
      handler: wrapHandoffTool(async ({ projectId }) => apiClient.get(projectPath(projectId))),
    },
    {
      name: "codebase_create_project",
      config: {
        description: "Create a Codebase project shell from a prompt.",
        inputSchema: z.object({
          prompt: z.string().min(1).max(50_000),
          model: z.string().min(1).optional(),
        }),
      },
      handler: wrapTool(async ({ prompt, model }) => apiClient.post("/api/v1/projects", {
        prompt,
        model,
      })),
    },
    {
      name: "codebase_list_files",
      config: {
        description: "List files in a project directory.",
        inputSchema: z.object({
          projectId: z.string().min(1),
          path: z.string().min(1).optional(),
        }),
      },
      handler: wrapTool(async ({ projectId, path }) => {
        const suffix = path === undefined ? "/files" : `/files?path=${encodeURIComponent(path)}`;
        return apiClient.get(projectPath(projectId, suffix));
      }),
    },
    {
      name: "codebase_get_file",
      config: {
        description: "Read a UTF-8 text file from a Codebase project.",
        inputSchema: z.object({
          projectId: z.string().min(1),
          path: z.string().min(1),
        }),
      },
      handler: wrapTool(async ({ projectId, path }) => apiClient.get(
        projectPath(projectId, `/files/${encodeFilePath(path)}`),
      )),
    },
  ];
}
