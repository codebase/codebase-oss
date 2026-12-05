/**
 * Unit tests for wsHandlers/chatHandlers.ts
 * Tier 2 — WS handlers tested with mock context
 */
import { describe, it, expect, vi } from 'vitest';
import { createMockContext } from './mockContext';
import {
  handleInteractiveQuestions,
  handleInteractiveQuestion,
  handleAssistantMessage,
  handleChatResponse,
  handleQuestionsComplete,
  handlePlanGenerating,
  handlePlanGenerated,
  handlePlanImported,
  handlePlanUpdated,
  handleTaskConfirmed,
  handleAssistantSummary,
} from '../chatHandlers';

describe('handleInteractiveQuestions', () => {
  it('should append questions message to messages', () => {
    const ctx = createMockContext();
    handleInteractiveQuestions({ data: { questions: [] } }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: string; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    const result = setterFn([]);
    expect(result.length).toBe(1);
    expect(result[0]!.role).toBe('assistant');
    expect(JSON.parse(result[0]!.content).type).toBe('interactive-questions');
  });
});

describe('handleInteractiveQuestion', () => {
  it('should wrap single question and set question state', () => {
    const ctx = createMockContext();
    handleInteractiveQuestion({
      data: { question: { id: 'q1', question: 'What color?', options: [], type: 'select' } },
      canFinish: true,
      questionNumber: 2,
    }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setCanFinishQuestions).toHaveBeenCalledWith(true);
    expect(ctx.setCurrentQuestionNumber).toHaveBeenCalledWith(2);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('');
    expect(ctx.setMessages).toHaveBeenCalled();
  });

  it('preserves selected answers when replaying a previous question', () => {
    const ctx = createMockContext();
    handleInteractiveQuestion({
      data: {
        selectedAnswer: ['tech', 'beauty'],
        question: {
          id: 'q3',
          question: 'Which video categories?',
          options: [{ id: 'tech', label: 'Tech' }],
          type: 'select',
        },
      },
      questionNumber: 3,
    }, ctx);

    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: string; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    const result = setterFn([]);
    expect(JSON.parse(result[0]!.content)._answers).toEqual({ q3: ['tech', 'beauty'] });
  });

  it('should trigger TTS with the question text', () => {
    const ctx = createMockContext();
    handleInteractiveQuestion({
      data: { question: { id: 'q1', question: 'Pick a color', options: [] } },
    }, ctx);
    expect(ctx.setLatestChatReply).toHaveBeenCalledWith('Pick a color');
  });
});

describe('handleAssistantMessage', () => {
  it('should append message and trigger TTS', () => {
    const ctx = createMockContext();
    handleAssistantMessage({ content: 'Got it!' }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
    expect(ctx.setLatestChatReply).toHaveBeenCalledWith('Got it!');
  });

  it('should use text field as fallback', () => {
    const ctx = createMockContext();
    handleAssistantMessage({ text: 'Acknowledged' }, ctx);
    expect(ctx.setLatestChatReply).toHaveBeenCalledWith('Acknowledged');
  });

  it('should not append when content is empty', () => {
    const ctx = createMockContext();
    handleAssistantMessage({}, ctx);
    expect(ctx.setMessages).not.toHaveBeenCalled();
  });
});

describe('handleChatResponse', () => {
  it('should fill empty assistant placeholder', () => {
    const ctx = createMockContext();
    handleChatResponse({ text: 'Hello there' }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: string; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    // When last message is empty assistant
    const prev = [{ id: 'x', role: 'assistant' as const, content: '', timestamp: '2024' }];
    const result = setterFn(prev);
    expect(result.length).toBe(1);
    expect(result[0]!.content).toBe('Hello there');
  });

  it('should append new message when no placeholder', () => {
    const ctx = createMockContext();
    handleChatResponse({ text: 'Reply' }, ctx);
    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: string; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    const prev = [{ id: 'x', role: 'user' as const, content: 'Hi', timestamp: '2024' }];
    const result = setterFn(prev);
    expect(result.length).toBe(2);
    expect(result[1]!.content).toBe('Reply');
  });

  it('should trigger TTS for chat replies', () => {
    const ctx = createMockContext();
    handleChatResponse({ text: 'Response text' }, ctx);
    expect(ctx.setLatestChatReply).toHaveBeenCalledWith('Response text');
  });

  it('should clear current progress step', () => {
    const ctx = createMockContext();
    handleChatResponse({ text: 'Hi' }, ctx);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('');
  });
});

describe('handleQuestionsComplete', () => {
  it('should clear canFinish and questionNumber', () => {
    const ctx = createMockContext();
    handleQuestionsComplete({}, ctx);
    expect(ctx.setCanFinishQuestions).toHaveBeenCalledWith(false);
    expect(ctx.setCurrentQuestionNumber).toHaveBeenCalledWith(0);
  });
});

describe('handlePlanGenerating', () => {
  it('should set plan loading and generating state', () => {
    const ctx = createMockContext();
    handlePlanGenerating({}, ctx);
    expect(ctx.setPlanLoading).toHaveBeenCalledWith(true);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Generating project plan...');
  });
});

describe('handlePlanGenerated', () => {
  it('should set plan markdown and clear loading state', () => {
    const ctx = createMockContext();
    handlePlanGenerated({ markdown: '# Plan', appName: 'MyApp' }, ctx);
    expect(ctx.setPlanMarkdown).toHaveBeenCalledWith('# Plan');
    expect(ctx.setPlanLoading).toHaveBeenCalledWith(false);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setActiveTab).toHaveBeenCalledWith('plan');
    expect(ctx.setAppName).toHaveBeenCalledWith('MyApp');
  });

  it('should append plan-ready message', () => {
    const ctx = createMockContext();
    handlePlanGenerated({ markdown: '# Plan' }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
  });

  it('does not replace the project name with the glue fallback', () => {
    const ctx = createMockContext();
    handlePlanGenerated({ markdown: '# Plan', appName: 'untitled-app' }, ctx);
    expect(ctx.setAppName).not.toHaveBeenCalled();
  });
});

describe('handlePlanImported', () => {
  it('sets plan state, adds plan.md, and switches to preview when auto-starting', () => {
    const ctx = createMockContext();
    handlePlanImported({ markdown: '# Imported Plan', startImmediately: true, appName: 'Imported App' }, ctx);

    expect(ctx.setPlanMarkdown).toHaveBeenCalledWith('# Imported Plan');
    expect(ctx.setPlanLoading).toHaveBeenCalledWith(false);
    expect(ctx.setRevisingPlan).toHaveBeenCalledWith(false);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setCurrentProgressStep).toHaveBeenCalledWith('Starting build from plan...');
    expect(ctx.setActiveTab).toHaveBeenCalledWith('preview');
    expect(ctx.setAppName).toHaveBeenCalledWith('Imported App');

    const setterFn = (ctx.setFiles as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ path: string; name: string; type: string; content?: string }>) => Array<{ path: string; name: string; type: string; content?: string }>;
    expect(setterFn([])).toEqual([
      { name: 'plan.md', path: 'plan.md', type: 'file', content: '# Imported Plan' },
    ]);
  });

  it('falls back to plan review mode when auto-start is false', () => {
    const ctx = createMockContext();
    handlePlanImported({ markdown: '# Imported Plan', startImmediately: false }, ctx);

    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    expect(ctx.setActiveTab).toHaveBeenCalledWith('plan');
    expect(ctx.setMessages).toHaveBeenCalled();
  });
});

describe('handlePlanUpdated', () => {
  it('should update markdown and clear all loading states', () => {
    const ctx = createMockContext();
    handlePlanUpdated({ markdown: '# Updated Plan' }, ctx);
    expect(ctx.setPlanMarkdown).toHaveBeenCalledWith('# Updated Plan');
    expect(ctx.setPlanLoading).toHaveBeenCalledWith(false);
    expect(ctx.setRevisingPlan).toHaveBeenCalledWith(false);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(false);
    // Revisions deliberately do NOT call setActiveTab — the user is
    // already on the plan tab while revising, so re-surfacing it would
    // yank focus on every update.
    expect(ctx.setActiveTab).not.toHaveBeenCalled();
  });
});

describe('handleTaskConfirmed', () => {
  it('should reset all build state and set generating true', () => {
    const ctx = createMockContext();
    handleTaskConfirmed({ data: {} }, ctx);
    expect(ctx.setIsGenerating).toHaveBeenCalledWith(true);
    expect(ctx.setBuildCompleted).toHaveBeenCalledWith(false);
    expect(ctx.setProgressSteps).toHaveBeenCalledWith([]);
    expect(ctx.setBuildLog).toHaveBeenCalledWith([]);
    expect(ctx.setPreviewErrors).toHaveBeenCalledWith([]);
    expect(ctx.setShowPreviewErrors).toHaveBeenCalledWith(false);
  });

  it('should append task-confirmed message', () => {
    const ctx = createMockContext();
    handleTaskConfirmed({ data: { features: ['auth'] } }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
  });
});

describe('handleAssistantSummary', () => {
  it('should strip type field and append summary message', () => {
    const ctx = createMockContext();
    handleAssistantSummary({
      type: 'assistant-summary',
      keyFeatures: ['Auth'],
      designApproach: ['Modern'],
    }, ctx);
    expect(ctx.setMessages).toHaveBeenCalled();
    const setterFn = (ctx.setMessages as ReturnType<typeof vi.fn>).mock.calls[0]![0] as (prev: Array<{ id: string; role: string; content: string; timestamp: string }>) => Array<{ id: string; role: string; content: string; timestamp: string }>;
    const result = setterFn([]);
    expect(result.length).toBe(1);
    const content = JSON.parse(result[0]!.content);
    expect(content.type).toBe('assistant-summary');
    // The 'type' from original data should be stripped from the data payload
    expect(content.data.type).toBeUndefined();
    expect(content.data.keyFeatures).toEqual(['Auth']);
  });
});
