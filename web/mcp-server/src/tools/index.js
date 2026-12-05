import * as z from "zod/v4";
import { defineToolDefinitions } from "./catalog.js";

export function getToolDefinitions(apiClient) {
  return defineToolDefinitions(apiClient, { z });
}
