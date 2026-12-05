import { authedBackendFetch } from '@/lib/backendAuth';
import { notifications } from '@mantine/notifications';
// Auth session fetched via next-auth useSession in parent hooks
import { getBackendHttpBase } from '../../utils';
import type { Message } from '../../types';
import type { WsHandlerContext, WsPayload } from './types';
import { persistWorkspaceSession } from '../workspaceSessionCache';
import { dedupeAdjacentAssistantReplies } from './restoredReplies';
import {
  applyPreQueueOutcome,
  isPreQueueMessage,
  parsePreQueueOutcome,
  withPreQueueTurn,
} from './preQueueOutcome';

type QuestionHistoryEntry = {
  question?: { id?: string };
  selectedAnswer?: unknown[];
};

export function restoreQuestionAnswers(
  messages: Message[],
  questionHistory: QuestionHistoryEntry[] | undefined,
): Message[] {
  const answersByQuestion = new Map<string, string[]>();
  for (const entry of questionHistory || []) {
    const questionId = String(entry?.question?.id || '');
    const selected = Array.isArray(entry?.selectedAnswer)
      ? entry.selectedAnswer.map(String).filter(Boolean)
      : [];
    if (questionId && selected.length > 0) answersByQuestion.set(questionId, selected);
  }
  if (answersByQuestion.size === 0) return messages;

  return messages.map((message) => {
    try {
      const parsed = JSON.parse(message.content);
      if (parsed.type !== 'interactive-questions' || !parsed._answered) return message;
      const questions = Array.isArray(parsed.data?.questions) ? parsed.data.questions : [];
      const restored = Object.fromEntries(
        questions
          .map((question: { id?: string }) => {
            const id = String(question?.id || '');
            return id && answersByQuestion.has(id) ? [id, answersByQuestion.get(id)] : null;
          })
          .filter(Boolean),
      );
      if (Object.keys(restored).length === 0) return message;
      return {
        ...message,
        content: JSON.stringify({ ...parsed, _answers: { ...parsed._answers, ...restored } }),
      };
    } catch {
      return message;
    }
  });
}

/**
 * Fold the stored transcript into what the chat already shows. Restore
 * placeholders (Q&A fallback, pre-queue turns) are replaced; real turns that
 * arrived live while the history was loading are kept after it, and turns the
 * store already has are not duplicated.
 */
export function mergeRestoredHistory(prev: Message[], restored: Message[]): Message[] {
  prev = dedupeAdjacentAssistantReplies(prev);
  restored = dedupeAdjacentAssistantReplies(restored);
  const key = (message: Pick<Message, 'role' | 'content'>) => `${message.role}\u0000${message.content}`;
  const live = prev.filter((message) => !message.id?.startsWith('restored-') && !isPreQueueMessage(message));
  if (live.length === 0) return restored;
  const stored = new Set(restored.map(key));
  if (live.length === prev.length && restored.every((message) => live.some((m) => key(m) === key(message)))) {
    // The chat already holds the full transcript (e.g. handleLoadSession).
    return prev;
  }
  return [...restored, ...live.filter((message) => !stored.has(key(message)))];
}

export function handleReady(data: WsPayload, ctx: WsHandlerContext, websocket: WebSocket): void {
  if (ctx.sessionModelRestoredRef.current) {
    // session-restored already set the correct model -- push it to backend
    ctx.sessionModelRestoredRef.current = false;
    if (ctx.selectedModelRef.current && websocket.readyState === WebSocket.OPEN) {
      websocket.send(JSON.stringify({ type: 'set-model', modelId: ctx.selectedModelRef.current }));
    }
  } else if (data.model && !ctx.selectedModelRef.current) {
    // New session, no prior model -- use server default
    ctx.setCurrentModel(data.model);
    ctx.setSelectedModel(data.model);
  } else if (ctx.selectedModelRef.current && websocket.readyState === WebSocket.OPEN) {
    // New session with localStorage preference -- push it to backend
    websocket.send(JSON.stringify({ type: 'set-model', modelId: ctx.selectedModelRef.current }));
  }
}

export function handleSessionRestored(data: WsPayload, ctx: WsHandlerContext): void {
  // A build refused or failed before queueing has no transcript or files of
  // its own; the snapshot carries its prompt and reason.
  const preQueueOutcome = data.buildRunning ? null : parsePreQueueOutcome(data.preQueueOutcome);

  if (['success', 'failed', 'aborted'].includes(data.buildOutcome)) {
    ctx.setBuildOutcome(data.buildOutcome);
  }
  if ('qualityNotes' in data) {
    ctx.setQualityNotes(data.qualityNotes && Array.isArray(data.qualityNotes.primary) ? data.qualityNotes : null);
  }

  // Restore projectId
  if (data.projectId) {
    ctx.setProjectId(data.projectId);
    localStorage.setItem('codebase_projectId', data.projectId);
  }
  if (data.projectUuid) {
    persistWorkspaceSession(String(data.projectUuid), data.sessionId || ctx.sessionIdRef.current);
    ctx.navigateToWorkspace(String(data.projectUuid));
  }
  if (data.appName && data.appName !== 'untitled-app') {
    ctx.setAppName(data.appName);
  }

  // If the server says a build is still running, seed the authoritative build
  // start time it stamped at markBuildStarted. WorkspacePage's SESSION_RESTORED
  // effect reads this key, so the resumed progress orb uses the ORIGINAL start
  // instead of the reconnect moment — the fix for "mid-build reload looks like
  // it restarted." Server time overrides any racy client-persisted value.
  if (data.buildRunning && data.projectId && typeof data.buildStartedAt === 'number' && data.buildStartedAt > 0) {
    try {
      localStorage.setItem(`codebase_easy_build_start_${data.projectId}`, String(data.buildStartedAt));
      localStorage.setItem(`codebase_build_start_${data.projectId}`, String(data.buildStartedAt));
    } catch { /* quota / private mode — non-fatal, falls back to client value */ }
  }

  // Preserve the user's Auto selection even when the last routed worker was a
  // concrete model. The concrete model remains in data.model for receipts.
  if (data.model) {
    const restoredModel = data.autoRouting === true ? 'd4f' : data.model;
    ctx.setCurrentModel(restoredModel);
    ctx.setSelectedModel(restoredModel);
    ctx.selectedModelRef.current = restoredModel; // sync ref immediately (before ready fires)
    ctx.sessionModelRestoredRef.current = true;
  }

  // Restore plan if available
  if (data.currentPlan) {
    ctx.setPlanMarkdown(data.currentPlan);
  }

  // Restore published state
  if (data.published) {
    ctx.setIsPublished(true);
  }

  // Build Q&A fallback messages (used if the session history fetch fails)
  const qaFallbackMessages: Message[] = [];
  if (data.qaHistory && data.qaHistory.length > 0) {
    for (const qa of data.qaHistory) {
      const selectedAnswer = (data.questionHistory || [])
        .find((entry: QuestionHistoryEntry) => entry?.question?.id === qa.questionId)
        ?.selectedAnswer;
      qaFallbackMessages.push({
        id: `restored-q-${qa.questionId}`,
        role: 'assistant',
        content: JSON.stringify({
          type: 'interactive-questions',
          data: {
            context: qa.questionText,
            questions: [{
              id: qa.questionId,
              question: qa.questionText,
              options: [],
              allowMultiple: false,
              required: false,
            }],
          },
          _adaptive: true,
          _answered: true,
          ...(Array.isArray(selectedAnswer) && selectedAnswer.length > 0
            ? { _answers: { [qa.questionId]: selectedAnswer.map(String) } }
            : {}),
        }),
        timestamp: new Date().toISOString(),
      });
      qaFallbackMessages.push({
        id: `restored-a-${qa.questionId}`,
        role: 'user',
        content: qa.answer,
        timestamp: new Date().toISOString(),
      });
    }
  }

  if (data.pendingQuestion) {
    const pendingQuestion = data.pendingQuestion;
    qaFallbackMessages.push({
      id: `restored-pending-${pendingQuestion.id || data.questionNumber || 'question'}`,
      role: 'assistant',
      content: JSON.stringify({
        type: 'interactive-questions',
        data: {
          context: pendingQuestion.question,
          questions: [pendingQuestion],
        },
        _adaptive: true,
        _questionNumber: data.questionNumber || 1,
      }),
      timestamp: new Date().toISOString(),
    });
    ctx.setCurrentQuestionNumber(data.questionNumber || 1);
  }

  if (qaFallbackMessages.length > 0) {
    ctx.setMessages(prev => {
      if (prev.length === 0) return qaFallbackMessages;
      const restoredPrevious = restoreQuestionAnswers(prev, data.questionHistory);
      if (!data.pendingQuestion) return restoredPrevious;

      const pendingId = String(data.pendingQuestion.id || '');
      const alreadyPresent = prev.some((message) => {
        try {
          const parsed = JSON.parse(message.content);
          return parsed.type === 'interactive-questions'
            && parsed.data?.questions?.some((question: { id?: string }) => String(question.id || '') === pendingId);
        } catch {
          return false;
        }
      });
      const pendingFallback = qaFallbackMessages[qaFallbackMessages.length - 1];
      return alreadyPresent || !pendingFallback
        ? restoredPrevious
        : [...restoredPrevious, pendingFallback];
    });
  }

  // Try to load the full chat from the backend session store (replaces Q&A-only fallback)
  // This runs on page refresh to restore the complete conversation.
  // Skip for template forks -- they get a fresh welcome message.
  if (data.sessionId && !data.forkedFrom) {
    (async () => {
      try {
        const base = getBackendHttpBase();
        // Session is scoped server-side to the authenticated caller; the
        // backend derives userId from the verified session cookie, so we
        // send credentials and no longer pass userId in the query.
        const resp = await authedBackendFetch(
          `${base}/sessions/${data.sessionId}`,
          { credentials: 'include' }
        );
        if (resp.ok) {
          const result = await resp.json() as {
            success: boolean;
            session: { messages: Array<{ role: string; content: string; timestamp?: string }> };
          };
          // The user may have switched sessions while this was in flight.
          if (ctx.sessionIdRef.current !== data.sessionId) return;
          if (result.session?.messages?.length > 0) {
            ctx.setMessages(prev => {
              const restoredMessages = result.session.messages.map((m: { role: string; content: string; timestamp?: string }) => ({
                id: `msg-${Date.now()}-${Math.random()}`,
                role: m.role as 'user' | 'assistant',
                content: m.content,
                timestamp: m.timestamp || new Date().toISOString(),
              }));
              const history = restoreQuestionAnswers(restoredMessages, data.questionHistory);
              const merged = mergeRestoredHistory(prev, history);
              if (merged === prev) return prev;
              return preQueueOutcome ? withPreQueueTurn(merged, preQueueOutcome) : merged;
            });
          }
        }
      } catch (err) {
        // Backend unavailable — Q&A fallback already set above; log for ops visibility
        console.warn('[Session] chat history fetch failed:', (err as Error)?.message);
      }
    })();
  }

  // Helper to fetch and set project files
  const fetchFiles = async (projId: string, needsPlan?: boolean) => {
    try {
      const base = getBackendHttpBase();
      const filesResp = await authedBackendFetch(`${base}/project/${encodeURIComponent(projId)}/files`);
      if (filesResp.ok) {
        const filesData = await filesResp.json() as { files: Array<{ name: string; path: string; fullPath: string; size: number }> };
        if (filesData.files?.length > 0) {
          ctx.setFiles(filesData.files.map((f: { name: string; path: string; fullPath?: string; size?: number }) => ({
            name: f.name,
            path: f.path,
            fullPath: f.fullPath || f.path,
            type: 'file' as const,
            size: f.size,
          })));

          // If plan wasn't provided by session but plan.md exists in files,
          // fetch its content and populate the Plan tab
          if (needsPlan) {
            const planFile = filesData.files.find((f: { name: string }) => f.name === 'plan.md');
            if (planFile) {
              try {
                const planResp = await authedBackendFetch(`${base}/project/${encodeURIComponent(projId)}/read-file?path=${encodeURIComponent(planFile.path)}`);
                if (planResp.ok) {
                  const planContent = await planResp.text();
                  if (planContent) {
                    ctx.setPlanMarkdown(planContent);
                  }
                }
              } catch (e) {
                console.error('Error fetching plan.md content:', e);
              }
            }
          }
        }
      }
    } catch (e) {
      console.error('Error fetching files after restore:', e);
    }
  };

  // Restore build logs & tool executions from backend (persisted in Convex)
  if (data.buildLogEntries?.length) {
    ctx.setBuildLog(data.buildLogEntries);
  }
  if (data.toolExecutionLog?.length) {
    ctx.setToolExecutions(data.toolExecutionLog);
  }

  // If a build is still running server-side (e.g. a mobile tab reloaded after
  // the screen turned off), resume the generating UI so the build view comes
  // back instead of freezing. Otherwise clear it — prevents a stuck spinner
  // when the WS dropped after the build already finished.
  if (data.buildRunning) {
    ctx.setIsGenerating(true);
  } else {
    ctx.setIsGenerating(false);
    ctx.setCurrentProgressStep('');
  }
  if (preQueueOutcome) applyPreQueueOutcome(preQueueOutcome, ctx);

  // If session didn't include a plan, tell fetchFiles to look for plan.md in the project
  const needsPlan = !data.currentPlan;

  if (data.forkedFrom && data.projectId) {
    // Template fork -- fresh slate with welcome message
    const templateName = data.templateTitle || 'a gallery project';
    ctx.setMessages([{
      id: `template-welcome-${Date.now()}`,
      role: 'assistant',
      content: `Started from **${templateName}**. The preview is loaded — what would you like to change?`,
      timestamp: new Date().toISOString(),
    }]);
    ctx.setBuildCompleted(true);
    // Preview state comes from Convex previewState subscription in usePreview.
    fetchFiles(data.projectId, needsPlan);
    ctx.setActiveTab('preview');
  } else if (data.buildRunning) {
    // Build is still streaming -- reconnect to live events
    // Backend sends catch-up progress/file events right after this message
    ctx.setIsGenerating(true);
    ctx.setCurrentProgressStep(data.pendingQuestion
      ? 'Question ready — choose an option to continue.'
      : 'Reconnected — resuming build...');
    if (data.projectId) fetchFiles(data.projectId, needsPlan);
  } else if (data.buildCompleted && data.projectId) {
    // Build finished -- show files + preview
    ctx.setBuildCompleted(true);
    // Preview state comes from Convex previewState subscription in usePreview.
    fetchFiles(data.projectId, needsPlan);
    ctx.setActiveTab('preview');
  } else if (data.buildInterrupted) {
    // Server crashed mid-build -- files preserved. Every reconnect replays this
    // snapshot, so the notice has a stable id and is added once.
    const interruptedId = `interrupted-${data.sessionId || ctx.sessionIdRef.current}`;
    ctx.setMessages(prev => prev.some((message) => message.id === interruptedId) ? prev : [...prev, {
      id: interruptedId,
      role: 'assistant',
      content: 'Previous build was interrupted. Your files are preserved — send a message to continue.',
      timestamp: new Date().toISOString(),
    }]);
    if (data.projectId) fetchFiles(data.projectId, needsPlan);
  }
}

export function handleSessionForked(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setIsPublished(false);
  if (data.newProjectId) ctx.setProjectId(data.newProjectId);
  notifications.show({
    title: 'Working on a copy',
    message: data.message || 'Created a copy — your published version stays in the gallery.',
    color: 'blue',
  });
}

export function handleModelChanged(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setCurrentModel(data.model);
  ctx.setSelectedModel(data.model);
}
