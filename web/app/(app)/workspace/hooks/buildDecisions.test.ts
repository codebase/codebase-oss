import { describe, expect, it } from 'vitest';
import { answerMessage, findOpenQuestion, markOpenQuestionAnswered, previousQuestionPayload, removeOpenQuestion } from './buildDecisions';
import type { Message } from '../types';

const q = (id: string, extra: Record<string, unknown> = {}, questions = [{ id, question: `Q ${id}`, options: [{ id: 'a', label: 'A' }], allowMultiple: false, required: true }]): Message => ({
  id: `m-${id}`, role: 'assistant', timestamp: '2026-09-23T00:00:00.000Z',
  content: JSON.stringify({ type: 'interactive-questions', data: { context: 'c', questions }, ...extra }),
});
const user = (id: string): Message => ({ id, role: 'user', content: 'hi', timestamp: '2026-09-23T00:00:00.000Z' });

describe('build decisions (product audit B5)', () => {
  it('finds the latest unanswered question and its flags', () => {
    const open = findOpenQuestion([user('u1'), q('q1', { _answered: true, _answers: { q1: ['a'] } }), q('q2', { _adaptive: true, _canFinish: true, _questionNumber: 2 })]);
    expect(open).toMatchObject({ messageId: 'm-q2', adaptive: true, canFinish: true, questionNumber: 2, agentQuestionId: null });
    expect(findOpenQuestion([q('q1', { _answered: true })])).toBeNull();
    expect(findOpenQuestion([{ id: 'x', role: 'assistant', content: 'plain text', timestamp: '' }])).toBeNull();
  });

  it('recognises a mid-build agent question', () => {
    expect(findOpenQuestion([q('q9', { _agentQuestion: true, _questionId: 'aq-1' })])?.agentQuestionId).toBe('aq-1');
    expect(answerMessage({ q9: ['a'] }, { adaptive: false, agentQuestionId: 'aq-1' })).toEqual({ type: 'agentQuestionAnswer', questionId: 'aq-1', answer: ['a'] });
  });

  it('routes adaptive and batch answers to the right message', () => {
    expect(answerMessage({ q2: ['a'] }, { adaptive: true, agentQuestionId: null })).toEqual({ type: 'questionAnswer', questionId: 'q2', answer: ['a'] });
    expect(answerMessage({ q1: ['a'], q2: ['b'] }, { adaptive: false, agentQuestionId: null })).toEqual({ type: 'questionsAnswers', questionsAnswers: { q1: ['a'], q2: ['b'] } });
  });

  it('locks the open card with its answers and can remove it for go-back', () => {
    const msgs = [q('q1', { _answered: true }), q('q2')];
    const locked = markOpenQuestionAnswered(msgs, { q2: ['a'] });
    expect(JSON.parse(locked[1]!.content)).toMatchObject({ _answered: true, _answers: { q2: ['a'] } });
    expect(JSON.parse(locked[0]!.content)._answers).toBeUndefined();
    expect(removeOpenQuestion(msgs)).toHaveLength(1);
  });

  it('describes the previous question for the go-back request', () => {
    const msgs = [q('q1', { _answered: true, _answers: { q1: ['a'] }, _questionNumber: 1 }), q('q2', { _questionNumber: 2 })];
    expect(previousQuestionPayload(msgs)).toMatchObject({ previousQuestionNumber: 1, previousAnswer: ['a'] });
    expect(previousQuestionPayload([q('q2')])).toEqual({});
  });
});
