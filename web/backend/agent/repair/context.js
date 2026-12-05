/**
 * Repair turn context: which model runs the repair, which tools it may call,
 * the conversation it runs on, and the root-first tool guard.
 */
import { ConversationManager } from '../conversationManager.js';
import { isProviderHealthyForRouting } from '../../services/providerHealthMonitor.js';
import { buildSystemPrompt } from '../systemPrompt.js';
import { getContextWindow } from '../../providers/registry.js';
import { sanitize } from '../promptSanitizer.js';
import { buildRunFor } from '../buildRun.js';

const REPAIR_BOOKKEEPING_TOOLS = new Set([
  'propose_plan',
  'task_create',
  'task_update',
  'task_list',
]);

export function selectRepairTurnTools(allTools = []) {
  return allTools.filter((tool) => !REPAIR_BOOKKEEPING_TOOLS.has(tool?.function?.name));
}

export function selectPostTimeoutRootRepairTools(allTools = [], enabled = false, targetPath = '') {
  const repairTools = selectRepairTurnTools(allTools);
  if (!enabled) return repairTools;
  return repairTools
    .filter((tool) => tool?.function?.name === 'write_file')
    .map((tool) => ({
      ...tool,
      function: {
        ...tool.function,
        description: `Replace ${targetPath || 'the named scaffold root'} now with a complete, self-contained implementation of the user's request. The existing root was already inspected by the platform; do not read or discuss it first.`,
        parameters: {
          ...tool.function.parameters,
          properties: {
            ...tool.function.parameters?.properties,
            path: {
              ...tool.function.parameters?.properties?.path,
              ...(targetPath ? { enum: [targetPath] } : {}),
            },
          },
        },
      },
    }));
}

/**
 * Which model runs the repair turn. In-house models that failed QA escalate
 * to Pro — but only if Pro's provider is actually up; sending the repair to
 * a provider the health monitor has marked down just burns the attempt and
 * the user's wait (H3). The current model then keeps the repair.
 */
export function repairModelTarget(session = {}, {
  isProviderHealthy = isProviderHealthyForRouting,
} = {}) {
  if (
    ['q27fp8', 'd4f'].includes(session.model)
    || ['codebase-qwen', 'codebase'].includes(session.provider)
  ) {
    if (isProviderHealthy('deepseek')) {
      return { provider: 'deepseek', model: 'deepseek-v4-pro' };
    }
    return { provider: session.provider, model: session.model, escalationSkipped: 'provider-unhealthy' };
  }
  return { provider: session.provider, model: session.model };
}

export function shouldUseFreshTimeoutRepairContext(session = {}, run = buildRunFor(session)) {
  const receipt = run?.routingReceipt;
  return receipt?.deterministicRecovery?.reason === 'validate-files-after-model-timeout'
    && run?.repair.timeoutContextReceipt !== receipt;
}

export async function prepareRepairConversation({
  session,
  run = buildRunFor(session),
  projectDir,
  repairTarget,
  repairPrompt,
  forceFreshContext = false,
  repairAttempt = null,
  buildSystemPromptFn = buildSystemPrompt,
  ConversationManagerClass = ConversationManager,
  getContextWindowFn = getContextWindow,
} = {}) {
  const receipt = run?.routingReceipt;
  const shouldUseFreshContext = (
    forceFreshContext && (
      run?.repair.contextReceipt !== receipt
      || run?.repair.contextAttempt !== repairAttempt
    )
  ) || shouldUseFreshTimeoutRepairContext(session, run);
  if (!shouldUseFreshContext) {
    session.conversation.addMessage({ role: 'user', content: repairPrompt });
    return session.conversation;
  }

  // `prompt` is the harness sessions' name for the request (validateAndRepair
  // characterization); live sessions carry originalPrompt.
  const originalPrompt = sanitize(String(
    session.originalPrompt || session.prompt || '',
  )).text.trim();
  const systemPrompt = await buildSystemPromptFn({
    projectRoot: projectDir,
    scaffoldId: session.scaffoldId,
    projectId: session.projectId,
    userId: session.userId,
    userPrompt: originalPrompt,
    // Repair fixes what exists; it must not expand scope or restyle.
    isFollowUp: true,
    explicitSkills: session.explicitSkills,
  });
  const conversation = new ConversationManagerClass({
    contextWindow: getContextWindowFn(repairTarget?.model),
  });
  conversation.setSystemPrompt(systemPrompt);
  conversation.addMessage({
    role: 'user',
    content: originalPrompt
      ? `ORIGINAL REQUEST (preserve this intent while repairing):\n${originalPrompt}\n\n${repairPrompt}`
      : repairPrompt,
  });
  session.conversation = conversation;
  if (run) {
    run.repair.contextReceipt = receipt;
    run.repair.contextAttempt = repairAttempt;
    run.repair.timeoutContextReceipt = receipt;
  }
  return conversation;
}

function normalizedToolPath(value) {
  return typeof value === 'string' ? value.replace(/^\.\//, '').replace(/\\/g, '/') : '';
}

/**
 * An untouched-root repair has one short model budget and the platform has
 * already identified the exact file. Permit only a complete root replacement
 * and constrain every mutation to that root. Keeping the policy active after a
 * write also avoids treating a rejected/stale write attempt as success and
 * reopening broad exploration.
 */
export function createPostTimeoutRootRepairGuard({ enabled = false, targetPath = '' } = {}) {
  if (!enabled || !targetPath) return () => null;
  const normalizedTarget = normalizedToolPath(targetPath);

  return ({ name, args = {} } = {}) => {
    const mutationPaths = name === 'multi_edit'
      ? (Array.isArray(args.edits) ? args.edits.map((edit) => normalizedToolPath(edit?.path)) : [])
      : ['write_file', 'edit_file'].includes(name)
        ? [normalizedToolPath(args.path)]
        : [];
    if (mutationPaths.length > 0 && mutationPaths.every((filePath) => filePath === normalizedTarget)) {
      return null;
    }

    return {
      allow: false,
      reason: 'post-timeout-root-first',
      message: `Error: REFUSED: replace ${normalizedTarget} now. The platform already identified the untouched scaffold root; reads, searches, commands, and non-root edits are disabled for this bounded wiring repair. Call write_file for the named root with a complete self-contained requested implementation.`,
    };
  };
}
