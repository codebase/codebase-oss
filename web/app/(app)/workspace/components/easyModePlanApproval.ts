/**
 * Is there a plan on screen waiting for the user's decision? Easy Mode used
 * this predicate to auto-approve; now it decides whether to show the plan
 * card (product audit B5). The user decides, never the page.
 */
export function isPlanAwaitingApproval({
  planMarkdown,
  planLoading,
  revisingPlan,
  isGenerating,
  buildCompleted,
}: {
  planMarkdown: string | null;
  planLoading: boolean;
  revisingPlan: boolean;
  isGenerating: boolean;
  buildCompleted: boolean;
}): boolean {
  return Boolean(planMarkdown) && !planLoading && !revisingPlan && !isGenerating && !buildCompleted;
}
