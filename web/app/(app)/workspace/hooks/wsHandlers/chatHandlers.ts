import type { WsHandlerContext, WsPayload } from './types';

export function handleInteractiveQuestions(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setMessages((prev) => [...prev, {
    id: `questions-${Date.now()}`,
    role: 'assistant',
    content: JSON.stringify({ type: 'interactive-questions', data: data.data }),
    timestamp: new Date().toISOString(),
  }]);
}

export function handleInteractiveQuestion(data: WsPayload, ctx: WsHandlerContext): void {
  // Single adaptive question -- wrap as interactive-questions for card rendering
  ctx.setIsGenerating(false);
  ctx.setCurrentProgressStep('');
  ctx.setCanFinishQuestions(data.canFinish || false);
  ctx.setCurrentQuestionNumber(data.questionNumber || 1);
  const singleQ = data.data?.question;
  if (singleQ) {
    const selectedAnswer = Array.isArray(data.data?.selectedAnswer)
      ? data.data.selectedAnswer.map(String)
      : [];
    const wrappedData = {
      context: data.data.context || '',
      questions: [{
        ...singleQ,
        allowMultiple: singleQ.allowMultiple || singleQ.type === 'checkbox' || singleQ.type === 'multiselect',
        required: true,
      }],
    };
    ctx.setMessages((prev) => [...prev, {
      id: `question-${Date.now()}`,
      role: 'assistant',
      content: JSON.stringify({
        type: 'interactive-questions',
        data: wrappedData,
        _adaptive: true,
        _canFinish: data.canFinish || false,
        _questionNumber: data.questionNumber || 1,
        ...(selectedAnswer.length > 0 && singleQ.id ? { _answers: { [singleQ.id]: selectedAnswer } } : {}),
      }),
      timestamp: new Date().toISOString(),
    }]);
    // TTS: speak the question aloud
    if (singleQ.question) {
      ctx.setLatestChatReply(singleQ.question);
    }
  }
}

export function handleAgentQuestion(data: WsPayload, ctx: WsHandlerContext): void {
  // Mid-build clarifying question from the agent's ask_user tool. Render it as
  // an interactive card (reusing the Q&A card) WITHOUT flipping isGenerating
  // off — the build is paused on the backend but still in progress. The answer
  // routes back as `agentQuestionAnswer` (see handleQuestionsSubmit).
  const question = data.question || data.data?.question;
  if (!question) return;
  const options: string[] = Array.isArray(data.options) ? data.options.map(String) : [];
  const questionId = data.questionId || `ask-${Date.now()}`;
  const wrappedData = {
    context: '',
    questions: [{
      id: questionId,
      question,
      type: 'select',
      options: options.map((o) => ({ id: o, label: o })),
      allowMultiple: false,
      required: true,
    }],
  };
  ctx.setMessages((prev) => [...prev, {
    id: `agent-question-${Date.now()}`,
    role: 'assistant',
    content: JSON.stringify({
      type: 'interactive-questions',
      data: wrappedData,
      _agentQuestion: true,
      _questionId: questionId,
    }),
    timestamp: new Date().toISOString(),
  }]);
  // TTS: speak the question aloud.
  ctx.setLatestChatReply(question);
}

export function handleAssistantMessage(data: WsPayload, ctx: WsHandlerContext): void {
  const text = data.content || data.text;
  if (text) {
    ctx.setMessages((prev) => [...prev, {
      id: `ack-${Date.now()}`,
      role: 'assistant',
      content: text,
      timestamp: new Date().toISOString(),
    }]);
    // TTS: speak acknowledgments
    ctx.setLatestChatReply(text);
  }
}

export function handleChatResponse(data: WsPayload, ctx: WsHandlerContext): void {
  // Conversational reply from Glue (chat router, question, feedback, or casual chat)
  ctx.setCurrentProgressStep('');
  if (data.text) {
    // Fill the empty assistant placeholder or append new message
    ctx.setMessages((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === 'assistant' && last.content === '') {
        return [...prev.slice(0, -1), { ...last, content: data.text }];
      }
      return [...prev, {
        id: `chat-${Date.now()}`,
        role: 'assistant',
        content: data.text,
        timestamp: new Date().toISOString(),
      }];
    });
    // Trigger TTS for chat replies
    ctx.setLatestChatReply(data.text);
  }
}

export function handleQuestionsComplete(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setCanFinishQuestions(false);
  ctx.setCurrentQuestionNumber(0);
}

export function handlePlanGenerating(_data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setPlanLoading(true);
  ctx.setIsGenerating(true);
  ctx.setCurrentProgressStep('Generating project plan...');
}

export function handlePlanGenerated(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setPlanMarkdown(data.markdown || '');
  ctx.setPlanLoading(false);

  // Agent-proposed plans (propose_plan tool) are non-blocking: the build is
  // still running, so don't flip isGenerating off or post a "plan ready"
  // approval prompt. Just make the plan available in the Plan tab.
  if (data.source === 'agent') {
    if (data.appName && data.appName !== 'untitled-app') ctx.setAppName(data.appName);
    return;
  }

  // Q&A flow: the build pauses here until the user approves or revises.
  ctx.setIsGenerating(false);
  ctx.setCurrentProgressStep('');
  ctx.setActiveTab('plan');
  if (data.appName && data.appName !== 'untitled-app') ctx.setAppName(data.appName);
  ctx.setMessages((prev) => [...prev, {
    id: `plan-${Date.now()}`,
    role: 'assistant',
    content: JSON.stringify({ type: 'plan-ready' }),
    timestamp: new Date().toISOString(),
  }]);
}

export function handlePlanImported(data: WsPayload, ctx: WsHandlerContext): void {
  const markdown = data.markdown || '';
  const startImmediately = data.startImmediately !== false;

  ctx.setPlanMarkdown(markdown);
  ctx.setPlanLoading(false);
  ctx.setRevisingPlan(false);
  ctx.setIsGenerating(startImmediately);
  ctx.setCurrentProgressStep(startImmediately ? 'Starting build from plan...' : '');
  ctx.setActiveTab(startImmediately ? 'preview' : 'plan');
  if (data.appName && data.appName !== 'untitled-app') ctx.setAppName(data.appName);

  ctx.setFiles((prev) => {
    const fileInfo = { name: 'plan.md', path: 'plan.md', type: 'file' as const, content: markdown };
    const existingIndex = prev.findIndex((file) => file.path === 'plan.md');
    if (existingIndex >= 0) {
      const updated = [...prev];
      updated[existingIndex] = { ...updated[existingIndex], ...fileInfo };
      return updated;
    }
    return [...prev, fileInfo];
  });

  if (!startImmediately) {
    ctx.setMessages((prev) => [...prev, {
      id: `plan-${Date.now()}`,
      role: 'assistant',
      content: JSON.stringify({ type: 'plan-ready' }),
      timestamp: new Date().toISOString(),
    }]);
  }
}

export function handlePlanUpdated(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setPlanMarkdown(data.markdown || '');
  ctx.setPlanLoading(false);
  ctx.setRevisingPlan(false);
  ctx.setIsGenerating(false);
  ctx.setCurrentProgressStep('');
}

export function handleTaskConfirmed(data: WsPayload, ctx: WsHandlerContext): void {
  ctx.setMessages((prev) => [...prev, {
    id: `task-confirmed-${Date.now()}`,
    role: 'assistant',
    content: JSON.stringify({ type: 'task-confirmed', data: data.data }),
    timestamp: new Date().toISOString(),
  }]);
  // Reset generating state to prepare for build timeline
  ctx.setIsGenerating(true);
  ctx.setBuildCompleted(false);
  ctx.setProgressSteps([]); ctx.setBuildLog([]); ctx.setPreviewErrors([]); ctx.setShowPreviewErrors(false); ctx.setTimelineSubtitle(''); ctx.setLatestNarration(''); ctx.setLastConfidence(null);
  ctx.setCurrentProgressStep('');
}

export function handleAssistantSummary(data: WsPayload, ctx: WsHandlerContext): void {
  // Backend sends {type, keyFeatures, designApproach, structure}
  // Store the payload (minus type) as the data for the card
  const summaryPayload = { ...data };
  delete summaryPayload.type;
  ctx.setMessages((prev) => [...prev, {
    id: `assistant-summary-${Date.now()}`,
    role: 'assistant',
    content: JSON.stringify({ type: 'assistant-summary', data: summaryPayload }),
    timestamp: new Date().toISOString(),
  }]);
}
