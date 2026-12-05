import { appendToConversationFile } from '../conversationFile.js';
import { ConversationManager } from '../conversationManager.js';
import { buildSystemPromptWithMeta } from '../systemPrompt.js';
import { getBackendToolDefinitions } from '../toolDefinitions.js';
import { ensureBackendCapability } from '../../lib/backendCapability.js';
import { sanitize } from '../promptSanitizer.js';

export function startFreshFollowUpConversation(session) {
  const previous = session.conversation;
  const conversation = new ConversationManager({
    contextWindow: previous.contextWindow,
    compactionThreshold: previous.compactionThreshold,
    keepRecentMessages: previous.keepRecentMessages,
  });
  session.conversation = conversation;
  session.appliedSkillsKey = undefined;
  return conversation;
}

export async function prepareConversation({ prompt, session, projectDir, isFollowUp = false, sendAll, log }) {
  // A later customer edit already carries bounded customer history and a
  // current project snapshot in its enriched prompt. Replaying the prior
  // agent/tool transcript makes tiny edits pay for every earlier build turn.
  // Keep that transcript in CONVERSATION.md for audit/recovery, but start the
  // provider-facing follow-up turn from a clean manager.
  const previousStats = isFollowUp ? session.conversation.getStats() : null;
  const conversation = isFollowUp
    ? startFreshFollowUpConversation(session)
    : session.conversation;

  // The system prompt is normally built once and reused for the life of the
  // session. Skills are the exception: the user can attach or drop them on any
  // turn, and a selection made after the first message would otherwise never
  // reach the model. Rebuild whenever the selection differs from what is
  // currently baked in — setSystemPrompt replaces messages[0] in place, so the
  // conversation history survives.
  const skillsKey = (session.explicitSkills ?? []).join(' ');
  const hasSystemPrompt =
    conversation.messages.length > 0 && conversation.messages[0].role === 'system';

  if (!hasSystemPrompt || skillsKey !== session.appliedSkillsKey) {
    // Probe (cached per process) before promising backend tools in the prompt:
    // a broken admin route must mean no tools and browser-storage wording.
    let backendToolsAvailable = !!session.projectId && getBackendToolDefinitions({ session }).length > 0;
    if (backendToolsAvailable) {
      backendToolsAvailable = await ensureBackendCapability()
        && getBackendToolDefinitions({ session }).length > 0;
    }
    // The model is routed before this point (nativeStreamProcessor), so the
    // tier decides whether the scaffold conventions ride along.
    const { prompt: systemPrompt, meta } = await buildSystemPromptWithMeta({
      projectRoot: projectDir,
      scaffoldId: session.scaffoldId,
      recipe: session.recipe,
      projectId: session.projectId,
      userId: session.userId,
      backendToolsAvailable,
      userPrompt: prompt,
      isFollowUp,
      originalPrompt: session.originalPrompt,
      explicitSkills: session.explicitSkills,
      modelId: session.model,
    });
    conversation.setSystemPrompt(systemPrompt);
    session.appliedSkillsKey = skillsKey;
    session.promptConventionsInjected = meta.conventionsInjected;
  }

  // The system prompt is provider context, not a new customer event. Initial
  // builds persist it once; follow-ups leave the historical copy on disk and
  // append only the new turn, avoiding repeated 50KB+ system prompt records.
  if (isFollowUp) conversation.markAllPersisted();

  const cleanPrompt = sanitize(prompt);
  if (cleanPrompt.redacted) {
    log.warn('Sanitized secrets from user prompt', {
      sessionId: session.sessionId,
      count: cleanPrompt.count,
      types: cleanPrompt.types,
    });
    sendAll('sanitized', {
      count: cleanPrompt.count,
      types: cleanPrompt.types,
    });
  }

  conversation.addMessage({ role: 'user', content: cleanPrompt.text });

  if (previousStats) {
    const currentStats = conversation.getStats();
    log.info('Started fresh follow-up provider context', {
      sessionId: session.sessionId,
      previousMessageCount: previousStats.messageCount,
      previousEstimatedTokens: previousStats.estimatedTokens,
      currentMessageCount: currentStats.messageCount,
      currentEstimatedTokens: currentStats.estimatedTokens,
    });
  }

  const unpersisted = conversation.getUnpersistedMessages();
  if (unpersisted.length > 0 && projectDir) {
    try {
      await appendToConversationFile(projectDir, unpersisted, session.sessionId);
      conversation.markAllPersisted();
    } catch (err) {
      log.warn('Failed to persist conversation', { error: err.message });
    }
  }

  return conversation;
}
