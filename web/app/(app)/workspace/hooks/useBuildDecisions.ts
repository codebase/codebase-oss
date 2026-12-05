'use client';

import { useCallback, useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { notifications } from '@mantine/notifications';
import type { Message, SpecMessageData } from '../types';
import { persistWorkspaceSession } from './workspaceSessionCache';
import {
  answerMessage,
  findOpenQuestion,
  markOpenQuestionAnswered,
  previousQuestionPayload,
  removeOpenQuestion,
} from './buildDecisions';

interface UseBuildDecisionsArgs {
  ws: WebSocket | null;
  safeSend: (payload: Record<string, unknown>) => boolean;
  messages: Message[];
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>;
  setIsGenerating: React.Dispatch<React.SetStateAction<boolean>>;
  setCurrentOutput: React.Dispatch<React.SetStateAction<string>>;
  setCurrentProgressStep: React.Dispatch<React.SetStateAction<string>>;
  setPlanLoading: React.Dispatch<React.SetStateAction<boolean>>;
  urlProjectUuid: string | null | undefined;
  currentSessionId: string;
}

/**
 * The decisions a build asks the user to make — answer or skip a question,
 * go back one, approve the plan, ask for changes — and the messages that
 * carry them. One implementation for every workspace surface.
 */
export function useBuildDecisions({
  ws, safeSend, messages, setMessages, setIsGenerating, setCurrentOutput,
  setCurrentProgressStep, setPlanLoading, urlProjectUuid, currentSessionId,
}: UseBuildDecisionsArgs) {
  const t = useTranslations('workspace');
  const openQuestion = useMemo(() => findOpenQuestion(messages), [messages]);

  const submitAnswers = useCallback((answers: Record<string, string[]>, _questionsData?: SpecMessageData['data'], isAdaptive?: boolean) => {
    const open = findOpenQuestion(messages);
    setMessages((prev) => markOpenQuestionAnswered(prev, answers));
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(answerMessage(answers, {
        adaptive: Boolean(isAdaptive ?? open?.adaptive),
        agentQuestionId: open?.agentQuestionId ?? null,
      })));
    }
    setIsGenerating(true);
    setCurrentOutput('');
  }, [ws, messages, setMessages, setIsGenerating, setCurrentOutput]);

  const skipQuestions = useCallback((answers: Record<string, string[]>) => {
    const questionId = Object.keys(answers)[0];
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'skipQuestions', questionId, answer: questionId ? answers[questionId] : [] }));
    }
    setMessages((prev) => markOpenQuestionAnswered(prev, answers));
    setIsGenerating(true);
  }, [ws, setMessages, setIsGenerating]);

  const previousQuestion = useCallback(() => {
    const sent = safeSend({ type: 'previousQuestion', ...previousQuestionPayload(messages) });
    if (!sent) {
      notifications.show({ title: t('notifications.couldNotGoBackTitle'), message: t('notifications.couldNotGoBackMessage'), color: 'red' });
      return;
    }
    setMessages((prev) => removeOpenQuestion(prev));
    setIsGenerating(true);
    setCurrentProgressStep(t('advanced.progress.loadingPreviousQuestion'));
  }, [messages, safeSend, setMessages, setIsGenerating, setCurrentProgressStep, t]);

  /** Approve the plan and start the build. Returns false if the socket is not open. */
  const approvePlan = useCallback((): boolean => {
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    persistWorkspaceSession(urlProjectUuid, currentSessionId);
    ws.send(JSON.stringify({ type: 'approve-plan' }));
    setIsGenerating(true);
    setCurrentProgressStep(t('advanced.progress.startingBuild'));
    return true;
  }, [ws, urlProjectUuid, currentSessionId, setIsGenerating, setCurrentProgressStep, t]);

  /** Ask for a revised plan. Returns false if the socket is not open or feedback is empty. */
  const requestPlanRevision = useCallback((feedback: string): boolean => {
    const text = feedback.trim();
    if (!text || !ws || ws.readyState !== WebSocket.OPEN) return false;
    setMessages((prev) => [...prev, { id: `user-${Date.now()}`, role: 'user', content: text, timestamp: new Date().toISOString() }]);
    setPlanLoading(true);
    setIsGenerating(true);
    setCurrentProgressStep(t('advanced.progress.revisingPlan'));
    ws.send(JSON.stringify({ type: 'revise-plan', feedback: text }));
    return true;
  }, [ws, setMessages, setPlanLoading, setIsGenerating, setCurrentProgressStep, t]);

  return { openQuestion, submitAnswers, skipQuestions, previousQuestion, approvePlan, requestPlanRevision };
}
