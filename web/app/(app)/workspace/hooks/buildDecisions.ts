import type { Message, SpecMessageData } from '../types';

/**
 * Pure helpers behind the question/plan decisions a build asks the user to
 * make. Shared by both workspace surfaces so neither can drift (product audit
 * B5: Easy Mode used to answer questions with option 1 and approve the plan
 * after 300 ms without showing either).
 */
export interface OpenQuestion {
  messageId: string;
  data: SpecMessageData['data'];
  adaptive: boolean;
  canFinish: boolean;
  questionNumber?: number;
  answers?: Record<string, string[]>;
  /** A mid-build ask_user question resumes the paused tool instead of the intake flow. */
  agentQuestionId: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- spec messages are loosely typed JSON from the socket
function parseSpec(message: Message | undefined): Record<string, any> | null {
  if (!message?.content) return null;
  try {
    const parsed = JSON.parse(message.content);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** The latest unanswered interactive-questions card, if any. */
export function findOpenQuestion(messages: Message[]): OpenQuestion | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]!;
    const parsed = parseSpec(message);
    if (parsed?.type !== 'interactive-questions' || parsed._answered) continue;
    if (!parsed.data?.questions?.length) return null;
    return {
      messageId: message.id,
      data: parsed.data,
      adaptive: Boolean(parsed._adaptive),
      canFinish: Boolean(parsed._canFinish),
      questionNumber: parsed._questionNumber,
      answers: parsed._answers,
      agentQuestionId: parsed._agentQuestion && parsed._questionId ? String(parsed._questionId) : null,
    };
  }
  return null;
}

/** Mark the latest open question answered so its card locks; no echo message. */
export function markOpenQuestionAnswered(messages: Message[], answers: Record<string, string[]>): Message[] {
  const updated = [...messages];
  for (let i = updated.length - 1; i >= 0; i -= 1) {
    const parsed = parseSpec(updated[i]);
    if (parsed?.type === 'interactive-questions' && !parsed._answered) {
      updated[i] = { ...updated[i]!, content: JSON.stringify({ ...parsed, _answered: true, _answers: answers }) };
      break;
    }
  }
  return updated;
}

/** Drop the latest open question (the user asked to go back to the previous one). */
export function removeOpenQuestion(messages: Message[]): Message[] {
  const updated = [...messages];
  for (let i = updated.length - 1; i >= 0; i -= 1) {
    const parsed = parseSpec(updated[i]);
    if (parsed?.type === 'interactive-questions' && !parsed._answered) {
      updated.splice(i, 1);
      break;
    }
  }
  return updated;
}

/** What the backend needs to re-open the question before the current one. */
export function previousQuestionPayload(messages: Message[]): {
  previousQuestion?: NonNullable<SpecMessageData['data']['questions']>[number];
  previousQuestionNumber?: number;
  previousAnswer?: string[];
} {
  let openIndex = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const parsed = parseSpec(messages[i]);
    if (parsed?.type === 'interactive-questions' && !parsed._answered) { openIndex = i; break; }
  }
  for (let i = openIndex - 1; i >= 0; i -= 1) {
    const parsed = parseSpec(messages[i]);
    const previousQuestion = parsed?.data?.questions?.[0];
    if (parsed?.type === 'interactive-questions' && previousQuestion) {
      return {
        previousQuestion,
        previousQuestionNumber: parsed._questionNumber,
        previousAnswer: previousQuestion.id ? parsed._answers?.[previousQuestion.id] || [] : [],
      };
    }
  }
  return {};
}

/** The WebSocket message that carries a set of answers to the backend. */
export function answerMessage(
  answers: Record<string, string[]>,
  { adaptive, agentQuestionId }: { adaptive: boolean; agentQuestionId: string | null },
): Record<string, unknown> {
  const firstKey = Object.keys(answers)[0];
  if (agentQuestionId) {
    return { type: 'agentQuestionAnswer', questionId: agentQuestionId, answer: firstKey ? answers[firstKey] : [] };
  }
  if (adaptive) {
    return { type: 'questionAnswer', questionId: firstKey, answer: firstKey ? answers[firstKey] : [] };
  }
  return { type: 'questionsAnswers', questionsAnswers: answers };
}
