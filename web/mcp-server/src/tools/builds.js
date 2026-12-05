import { wrapHandoffTool, wrapTool } from "../result.js";

export function getBuildToolDefinitions(apiClient, { z }) {
  return [
    {
      name: "codebase_start_build",
      config: {
        description: "Trigger a Codebase build and return a session ID for polling. Pass the same "
          + "idempotencyKey when retrying so a repeated call returns the original build instead of "
          + "starting (and charging for) a second one. For a Base onchain app pass scaffold "
          + "\"scaffold-base\" with a recipe: payments (tips, checkout, donations), social (GM, "
          + "guestbooks, polls), game (a mini-game with onchain scores) or mint (an ERC-721 mint page).",
        inputSchema: z.object({
          prompt: z.string().min(1),
          model: z.string().optional(),
          projectId: z.string().optional(),
          scaffold: z.string().optional(),
          recipe: z.enum(["payments", "social", "game", "mint"]).optional(),
          idempotencyKey: z.string().min(1).max(255).optional(),
        }),
      },
      handler: wrapHandoffTool(async ({ prompt, model, projectId, scaffold, recipe, idempotencyKey }) => apiClient.post(
        "/api/v1/builds",
        { prompt, model, projectId, ...(scaffold ? { scaffold } : {}), ...(recipe ? { recipe } : {}) },
        ...(idempotencyKey ? [{ idempotencyKey }] : []),
      )),
    },
    {
      name: "codebase_get_build_status",
      config: {
        description: "Poll the current status for an existing build session. Once the build ends, "
          + "hand the result to your human: summary says what a completed build made, previewUrl is a private preview link that works in their browser "
          + "(it carries a short-lived token, so share it before previewExpiresAt and poll again for a fresh one), "
          + "workspaceUrl opens the project in Codebase, sourceUrl downloads the code, and failure "
          + "({ code, message, retryable }) explains a build that did not succeed.",
        inputSchema: z.object({
          sessionId: z.string().min(1),
        }),
      },
      handler: wrapHandoffTool(async ({ sessionId }) => apiClient.get(`/api/v1/builds/${encodeURIComponent(sessionId)}/status`)),
    },
    {
      name: "codebase_get_build_preview",
      config: {
        description: "Start (or reuse) the live preview for a build and return previewUrl, a private preview "
          + "link your human can open, plus workspaceUrl and sourceUrl.",
        inputSchema: z.object({
          sessionId: z.string().min(1),
        }),
      },
      handler: wrapHandoffTool(async ({ sessionId }) => apiClient.post(
        `/api/v1/builds/${encodeURIComponent(sessionId)}/preview`,
        {},
      )),
    },
    {
      name: "codebase_stop_build",
      config: {
        description: "Cancel an active Codebase build session.",
        inputSchema: z.object({
          sessionId: z.string().min(1),
        }),
      },
      handler: wrapTool(async ({ sessionId }) => apiClient.post(
        `/api/v1/builds/${encodeURIComponent(sessionId)}/cancel`,
        {},
      )),
    },
  ];
}
