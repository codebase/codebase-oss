import { getBuildToolDefinitions } from "./builds.js";
import { getDeployToolDefinitions } from "./deploys.js";
import { getGalleryToolDefinitions } from "./gallery.js";
import { getPlatformToolDefinitions } from "./platform.js";
import { getProjectToolDefinitions } from "./projects.js";

/**
 * Every Codebase tool, built with the caller's zod. No package imports here,
 * so the backend's hosted endpoint can load this file with its own copies of
 * zod and the MCP SDK.
 */
export function defineToolDefinitions(apiClient, { z }) {
  return [
    ...getPlatformToolDefinitions(apiClient, { z }),
    ...getProjectToolDefinitions(apiClient, { z }),
    ...getBuildToolDefinitions(apiClient, { z }),
    ...getDeployToolDefinitions(apiClient, { z }),
    ...getGalleryToolDefinitions(apiClient, { z }),
  ];
}
