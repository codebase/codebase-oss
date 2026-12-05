import { wrapTool } from "../result.js";

export function getGalleryToolDefinitions(apiClient, { z }) {
  return [
    {
      name: "codebase_list_gallery",
      config: {
        description: "Browse published Codebase gallery projects.",
        inputSchema: z.object({
          limit: z.number().int().positive().max(100).optional(),
          sort: z.string().min(1).optional(),
          cursor: z.string().min(1).optional(),
        }),
      },
      handler: wrapTool(async ({ limit, sort, cursor }) => {
        const query = new URLSearchParams();
        if (limit !== undefined) query.set("limit", String(limit));
        if (sort !== undefined) query.set("sort", sort);
        if (cursor !== undefined) query.set("cursor", cursor);
        const suffix = query.size > 0 ? `?${query}` : "";
        return apiClient.get(`/api/v1/gallery${suffix}`);
      }),
    },
    {
      name: "codebase_publish",
      config: {
        description: "List an owned Codebase project in the public gallery. Gallery only: this does not deploy or host the site (use codebase_deploy).",
        inputSchema: z.object({
          projectId: z.string().min(1),
          title: z.string().max(200).optional(),
          description: z.string().max(500).optional(),
          tags: z.array(z.string().min(1)).max(10).optional(),
        }),
      },
      handler: wrapTool(async ({ projectId, title, description, tags }) => apiClient.post(
        "/api/v1/gallery/publish",
        { projectId, title, description, tags },
      )),
    },
    {
      name: "codebase_unpublish",
      config: {
        description: "Remove an owned Codebase project from the public gallery. Gallery only: this does not take a hosted site offline (use codebase_unpublish_site).",
        inputSchema: z.object({
          projectId: z.string().min(1),
        }),
      },
      handler: wrapTool(async ({ projectId }) => apiClient.post(
        "/api/v1/gallery/unpublish",
        { projectId },
      )),
    },
  ];
}
