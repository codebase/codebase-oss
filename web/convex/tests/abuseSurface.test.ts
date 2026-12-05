import { describe, expect, it } from "vitest";
import * as projectChats from "../projectChats";
import * as workspaceTasks from "../workspaceTasks";
import * as prompts from "../prompts";
import * as publishedAnalytics from "../publishedAnalytics";

// These functions take a bare id with no caller check (or run a full-table
// job), so exposing them publicly let anyone holding the Convex URL read or
// rewrite other users' data. They must stay reachable only from the backend.
const MUST_BE_INTERNAL: Array<[string, unknown]> = [
  ["projectChats.create", projectChats.create],
  ["projectChats.list", projectChats.list],
  ["projectChats.get", projectChats.get],
  ["projectChats.getBySession", projectChats.getBySession],
  ["projectChats.archive", projectChats.archive],
  ["projectChats.rename", projectChats.rename],
  ["projectChats.remove", projectChats.remove],
  ["projectChats.updateMessageCount", projectChats.updateMessageCount],
  ["workspaceTasks.create", workspaceTasks.create],
  ["workspaceTasks.listBySession", workspaceTasks.listBySession],
  ["workspaceTasks.updateStatus", workspaceTasks.updateStatus],
  ["workspaceTasks.assign", workspaceTasks.assign],
  ["prompts.backfillPromptTags", prompts.backfillPromptTags],
  ["prompts.recomputeSharedStats", prompts.recomputeSharedStats],
  ["publishedAnalytics.recordPageView", publishedAnalytics.recordPageView],
];

describe("public Convex surface (abuse paths)", () => {
  it.each(MUST_BE_INTERNAL)("%s is internal-only", (_name, fn) => {
    const registered = fn as { isInternal?: boolean; isPublic?: boolean };
    expect(registered.isInternal).toBe(true);
    expect(registered.isPublic).toBeUndefined();
  });
});
