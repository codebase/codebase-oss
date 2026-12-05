/**
 * Question pipeline handlers.
 *
 * Handles user answers to interactive questions, single adaptive question
 * answers, and question skipping.
 */
import { send, sendError, sendToSession } from './protocol.js';
import { getSession, persistSession } from '../agent/sessionManager.js';
import { generateNextQuestion } from '../codex/questionGeneration.js';
import { glueGeneratePlan, glueGenerateAppName, glueAcknowledge, isGlueAvailable } from '../glue/glueClient.js';
import { promises as fs } from 'fs';
import path from 'path';
import { extractFeatures } from './formatters.js';
import { startBuildFromQA } from './planHandlers.js';
import { isPipelineCancelled } from './pipelineCancellation.js';
import { resolveScaffoldFromQA } from '../services/scaffoldResolver.js';
import { createLogger } from '../lib/logger.js';
import { isDirectInitialScaffold } from '../services/buildWorkflowPolicy.js';

const log = createLogger('QuestionHandlers');

export function shouldGeneratePrebuildPlan(scaffoldId) {
  return !isDirectInitialScaffold(scaffoldId);
}

export function keepMeaningfulAppName(session, generatedName) {
  const candidate = String(generatedName || '').trim();
  if (candidate && candidate !== 'untitled-app') {
    session.appName = candidate;
  }
  return session.appName || '';
}

/**
 * Pin the starter BEFORE the plan is written, so the plan describes the project
 * that will actually be built.
 *
 * Planning used to run with no knowledge of the scaffold: it chose its own
 * stack and file tree, the user approved that, and the build engine then cloned
 * a different skeleton. Resolving here also means planHandlers reuses this
 * decision instead of resolving again and possibly differently.
 *
 * @param {any} session
 * @returns {Promise<string|undefined>}
 */
export async function pinScaffoldForPlan(session) {
  if (session.scaffoldId) return session.scaffoldId;
  try {
    let resolved = await resolveScaffoldFromQA(
      session.originalPrompt, session.qaHistory || [],
    );
    if (resolved.source === 'fallback' && (session.qaHistory || []).length > 0) {
      const promptOnly = await resolveScaffoldFromQA(session.originalPrompt, []);
      if (promptOnly.source !== 'fallback') {
        log.warn('QA scaffold routing degraded; reusing healthy prompt-only decision', {
          sessionId: session.sessionId,
          failedScaffoldId: resolved.scaffoldId,
          scaffoldId: promptOnly.scaffoldId,
        });
        resolved = promptOnly;
      }
    }
    const { scaffoldId, reason } = resolved;
    session.scaffoldId = scaffoldId;
    log.info('Scaffold pinned before planning', { sessionId: session.sessionId, scaffoldId, reason });
  } catch (err) {
    // Routing failure must not block planning — the plan is simply written
    // without starter context, which is the old behaviour.
    log.warn('Could not resolve scaffold before planning', { error: err.message });
  }
  return session.scaffoldId;
}

function normalizeSelectedAnswer(answer) {
  if (Array.isArray(answer)) return answer.map((value) => String(value));
  if (answer === undefined || answer === null) return [];
  return [String(answer)];
}

const OTHER_PREFIX = '__other:';

/**
 * Resolve a mid-build `ask_user` question (the agent's blocking ask_user tool).
 * The matching question's Promise lives on session.pendingAgentQuestion; we
 * decode the card's answer ids (free text arrives as `__other:<text>`) and
 * resolve it so the awaiting tool handler — and the build — resumes.
 */
export function handleAgentQuestionAnswer(parsed, sessionId) {
  const session = getSession(sessionId);
  const pending = session?.pendingAgentQuestion;
  if (!pending || pending.questionId !== parsed.questionId) return; // stale or already resolved
  clearTimeout(pending.timer);
  session.pendingAgentQuestion = null;
  const raw = Array.isArray(parsed.answer) ? parsed.answer : [parsed.answer];
  const decoded = raw
    .map((value) => String(value ?? ''))
    .map((value) => (value.startsWith(OTHER_PREFIX) ? value.slice(OTHER_PREFIX.length) : value))
    .map((value) => value.trim())
    .filter(Boolean);
  pending.resolve(decoded.join(', ') || '(no answer given)');
}

function updateQuestionHistoryAnswer(session, question, questionNumber, selectedAnswer, answerText, isCustom) {
  session.questionHistory = Array.isArray(session.questionHistory) ? session.questionHistory : [];
  const qId = question?.id;
  let index = -1;

  for (let i = session.questionHistory.length - 1; i >= 0; i--) {
    const entry = session.questionHistory[i];
    if (
      (qId && entry?.question?.id === qId) ||
      Number(entry?.questionNumber || 0) === Number(questionNumber || 0)
    ) {
      index = i;
      break;
    }
  }

  const nextEntry = {
    questionNumber,
    question,
    selectedAnswer,
    answerText,
    isCustom,
  };

  if (index >= 0) {
    session.questionHistory[index] = {
      ...session.questionHistory[index],
      ...nextEntry,
    };
    return;
  }

  session.questionHistory.push(nextEntry);
}

function fallbackQuestionEntryFromClient(parsed, fallbackQuestionNumber) {
  if (!parsed.previousQuestion || typeof parsed.previousQuestion !== 'object') return null;
  return {
    questionNumber: Number(parsed.previousQuestionNumber || fallbackQuestionNumber || 1),
    question: parsed.previousQuestion,
    selectedAnswer: normalizeSelectedAnswer(parsed.previousAnswer),
  };
}

function deriveSelectedAnswerFromText(question, answerText) {
  if (!answerText || !Array.isArray(question?.options)) return [];
  const answerParts = String(answerText)
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (answerParts.length === 0) return [];

  return question.options
    .filter((option) => answerParts.includes(String(option.label || option.id || '').toLowerCase()))
    .map((option) => String(option.id));
}

/**
 * Handle user's answers to interactive questions.
 * Sends "task-confirmed", then starts the build turn.
 */
export async function handleQuestionsAnswers(ws, parsed, sessionId) {
  const session = getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session. Send a message first.');
    return;
  }

  if (isPipelineCancelled(session)) return;

  if (session.state !== 'waiting_answers' && session.state !== 'waiting_answer') {
    sendError(ws, 'Not waiting for answers.');
    return;
  }

  const answers = parsed.questionsAnswers || parsed.answers || {};

  // Store answers into qaHistory so startBuildFromQA can format them
  if (!session.qaHistory) session.qaHistory = [];
  const features = extractFeatures(answers);
  for (const feat of features) {
    session.qaHistory.push({ questionId: 'batch', questionText: 'Feature', answer: feat, isCustom: false });
  }

  // Generate a plan and wait for user approval before building
  if (isGlueAvailable()) {
    const scaffoldId = await pinScaffoldForPlan(session);
    if (!shouldGeneratePrebuildPlan(scaffoldId)) {
      await startBuildFromQA(ws, session, sessionId, null);
      return;
    }
    try {
      sendToSession(session, ws, 'plan-generating', {});
      const planMarkdown = await glueGeneratePlan(
        session.originalPrompt, session.qaHistory, scaffoldId,
      );
      if (isPipelineCancelled(session)) return;
      session.currentPlan = planMarkdown;

      if (session.projectDir) {
        try {
          await fs.writeFile(path.join(session.projectDir, 'plan.md'), planMarkdown, 'utf-8');
        } catch (err) {
          console.warn(`[WS] Failed to write plan.md: ${err.message}`);
        }
      }

      // Generate app name (non-blocking)
      let appName = '';
      try {
        appName = keepMeaningfulAppName(
          session,
          await glueGenerateAppName(session.originalPrompt, session.qaHistory),
        );
      } catch (nameErr) {
        console.warn(`[WS] App name generation failed: ${nameErr.message}`);
      }

      if (isPipelineCancelled(session)) return;
      persistSession(sessionId);

      sendToSession(session, ws, 'plan-generated', {
        markdown: planMarkdown,
        projectId: session.projectId,
        appName,
      });
      return; // Wait for user to approve or revise before building
    } catch (err) {
      console.warn(`[WS] Plan generation failed on batch answers, falling back: ${err.message}`);
    }
  }

  // Fallback: no Glue or plan generation failed — go straight to build
  await startBuildFromQA(ws, session, sessionId, null);
}

/**
 * Handle a single answer to an adaptive question.
 * Pushes answer to qaHistory, then generates the next question or starts building.
 */
export async function handleQuestionAnswer(ws, parsed, sessionId) {
  const session = getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session. Send a message first.');
    return;
  }

  if (isPipelineCancelled(session)) return;

  if (session.state !== 'waiting_answer') {
    sendError(ws, 'Not waiting for an answer.');
    return;
  }

  const { questionId, answer } = parsed;
  const lastQ = session.lastQuestion;
  const selectedAnswer = normalizeSelectedAnswer(answer);

  // Resolve human-readable answer text
  let answerText = '';
  let isCustom = false;

  if (selectedAnswer.length > 0) {
    const parts = selectedAnswer.map((a) => {
      if (typeof a === 'string' && a.startsWith('__other:')) {
        isCustom = true;
        return a.slice('__other:'.length);
      }
      // Look up label from lastQuestion options
      const opt = lastQ?.options?.find((o) => o.id === a);
      return opt?.label || a;
    });
    answerText = parts.join(', ');
  } else {
    answerText = '';
  }

  updateQuestionHistoryAnswer(
    session,
    lastQ,
    session.questionCount,
    selectedAnswer,
    answerText,
    isCustom
  );

  // Store in Q&A history
  if (!session.qaHistory) session.qaHistory = [];
  session.qaHistory.push({
    questionId: questionId || lastQ?.id || `q${session.questionCount}`,
    questionText: lastQ?.question || 'Unknown question',
    answer: answerText,
    isCustom,
  });

  // Persist after each answer
  persistSession(sessionId);

  console.log(
    `[WS] Answer received [${sessionId}]: Q${session.questionCount} → ${answerText}`
  );

  // Fire-and-forget: a quick "nice choice" style ack via Glue, sent as a
  // narration event so the chat surfaces it AND the TTS layer speaks it
  // (when the user has narration enabled).
  if (isGlueAvailable() && lastQ?.question) {
    glueAcknowledge(lastQ.question, answerText)
      .then((ackText) => {
        if (!ackText) return;
        sendToSession(session, ws, 'narration', { text: ackText });
      })
      .catch((err) => {
        console.warn(`[WS] Per-answer ack failed: ${err.message}`);
      });
  }

  // Generate the next question (or finish)
  try {
    const result = await generateNextQuestion(session, ws);
    if (isPipelineCancelled(session)) return;
    if (result.done) {
      // Try to generate a plan via Glue before building
      if (isGlueAvailable()) {
        const scaffoldId = await pinScaffoldForPlan(session);
        if (!shouldGeneratePrebuildPlan(scaffoldId)) {
          await startBuildFromQA(ws, session, sessionId, result.summary);
          return;
        }
        try {
          sendToSession(session, ws, 'plan-generating', {});
          const planMarkdown = await glueGeneratePlan(
            session.originalPrompt, session.qaHistory, scaffoldId,
          );
          if (isPipelineCancelled(session)) return;
          session.currentPlan = planMarkdown;

          // Write plan.md to project dir
          if (session.projectDir) {
            try {
              await fs.writeFile(path.join(session.projectDir, 'plan.md'), planMarkdown, 'utf-8');
            } catch (err) {
              console.warn(`[WS] Failed to write plan.md: ${err.message}`);
            }
          }

          // Generate app name in parallel (non-blocking)
          let appName = '';
          try {
            appName = keepMeaningfulAppName(
              session,
              await glueGenerateAppName(session.originalPrompt, session.qaHistory),
            );
          } catch (nameErr) {
            console.warn(`[WS] App name generation failed: ${nameErr.message}`);
          }

          if (isPipelineCancelled(session)) return;
          // Persist after plan generated
          persistSession(sessionId);

          sendToSession(session, ws, 'plan-generated', {
            markdown: planMarkdown,
            projectId: session.projectId,
            appName,
          });
          return; // Wait for user to approve or revise
        } catch (err) {
          console.warn(`[WS] Plan generation failed, falling back to direct build: ${err.message}`);
        }
      }
      // Fallback: no Glue or plan generation failed — go straight to build
      await startBuildFromQA(ws, session, sessionId, result.summary);
    }
  } catch (error) {
    console.error(`[WS] Next question generation failed [${sessionId}]:`, error.message);
  }
}

/**
 * Rewind one adaptive question so the user can edit the previous answer.
 */
export async function handlePreviousQuestion(ws, parsed, sessionId) {
  const session = getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session.');
    return;
  }

  if (session.state !== 'waiting_answer') {
    sendError(ws, 'Not waiting for an answer.');
    return;
  }

  if (!Array.isArray(session.qaHistory) || session.qaHistory.length === 0) {
    sendError(ws, 'No previous answer to edit.');
    return;
  }

  session.questionHistory = Array.isArray(session.questionHistory) ? session.questionHistory : [];
  const previousAnswer = session.qaHistory.pop();
  const fallbackQuestionNumber = Math.max(1, Number(session.questionCount || 1) - 1);
  let targetEntry = session.questionHistory
    .slice()
    .reverse()
    .find((entry) => entry?.question?.id && entry.question.id === previousAnswer?.questionId);

  if (!targetEntry) {
    targetEntry = session.questionHistory
      .slice()
      .reverse()
      .find((entry) => Number(entry?.questionNumber || 0) === fallbackQuestionNumber);
  }

  if (!targetEntry?.question) {
    targetEntry = fallbackQuestionEntryFromClient(parsed, fallbackQuestionNumber);
  }

  if (!targetEntry?.question) {
    if (previousAnswer) session.qaHistory.push(previousAnswer);
    sendError(ws, 'Could not restore the previous question.');
    return;
  }

  const questionNumber = Math.max(1, Number(targetEntry.questionNumber || fallbackQuestionNumber));
  let selectedAnswer = normalizeSelectedAnswer(
    targetEntry.selectedAnswer?.length ? targetEntry.selectedAnswer : parsed.previousAnswer
  );
  if (selectedAnswer.length === 0) {
    selectedAnswer = deriveSelectedAnswerFromText(targetEntry.question, previousAnswer?.answer);
  }

  session.questionCount = questionNumber;
  session.lastQuestion = targetEntry.question;
  session.state = 'waiting_answer';
  session.questionHistory = session.questionHistory
    .filter((entry) => Number(entry?.questionNumber || 0) <= questionNumber);

  const existingIndex = session.questionHistory.findIndex(
    (entry) => entry?.question?.id === targetEntry.question?.id
      || Number(entry?.questionNumber || 0) === questionNumber
  );
  const updatedEntry = {
    ...targetEntry,
    questionNumber,
    selectedAnswer,
  };
  if (existingIndex >= 0) {
    session.questionHistory[existingIndex] = updatedEntry;
  } else {
    session.questionHistory.push(updatedEntry);
  }

  persistSession(sessionId);

  send(ws, 'interactive-question', {
    questionNumber,
    canFinish: questionNumber >= 1,
    data: {
      context:
        questionNumber === 1
          ? `Let's plan your project: "${session.originalPrompt}"`
          : `Question ${questionNumber} — editing your previous answer`,
      question: targetEntry.question,
      selectedAnswer,
    },
  });
}

/**
 * Handle user wanting to skip remaining questions and start building.
 */
export async function handleSkipQuestions(ws, parsed, sessionId) {
  const session = getSession(sessionId);
  if (!session) {
    sendError(ws, 'No active session.');
    return;
  }

  if (isPipelineCancelled(session)) return;

  if (session.questionCount < 1) {
    sendError(ws, 'Please answer the current question before continuing.');
    return;
  }

  const selectedAnswer = normalizeSelectedAnswer(parsed?.answer);
  if (selectedAnswer.length > 0 && session.lastQuestion) {
    let isCustom = false;
    const answerText = selectedAnswer.map((answer) => {
      if (answer.startsWith(OTHER_PREFIX)) {
        isCustom = true;
        return answer.slice(OTHER_PREFIX.length);
      }
      return session.lastQuestion.options?.find((option) => option.id === answer)?.label || answer;
    }).join(', ');
    updateQuestionHistoryAnswer(
      session,
      session.lastQuestion,
      session.questionCount,
      selectedAnswer,
      answerText,
      isCustom,
    );
    session.qaHistory = Array.isArray(session.qaHistory) ? session.qaHistory : [];
    const questionId = parsed?.questionId || session.lastQuestion.id || `q${session.questionCount}`;
    session.qaHistory = session.qaHistory.filter((entry) => entry.questionId !== questionId);
    session.qaHistory.push({
      questionId,
      questionText: session.lastQuestion.question || 'Unknown question',
      answer: answerText,
      isCustom,
    });
    persistSession(sessionId);
  }

  console.log(`[WS] User skipping questions after ${session.questionCount} [${sessionId}]`);

  send(ws, 'questions-complete', {
    summary: 'Preparing your build from your answers...',
  });

  // Try to generate a plan via Glue before building
  if (isGlueAvailable()) {
    const scaffoldId = await pinScaffoldForPlan(session);
    if (!shouldGeneratePrebuildPlan(scaffoldId)) {
      await startBuildFromQA(ws, session, sessionId, null);
      return;
    }
    try {
      sendToSession(session, ws, 'plan-generating', {});
      const planMarkdown = await glueGeneratePlan(
        session.originalPrompt, session.qaHistory, scaffoldId,
      );
      if (isPipelineCancelled(session)) return;
      session.currentPlan = planMarkdown;

      if (session.projectDir) {
        try {
          await fs.writeFile(path.join(session.projectDir, 'plan.md'), planMarkdown, 'utf-8');
        } catch (err) {
          console.warn(`[WS] Failed to write plan.md: ${err.message}`);
        }
      }

      // Generate app name (non-blocking)
      let appName = '';
      try {
        appName = keepMeaningfulAppName(
          session,
          await glueGenerateAppName(session.originalPrompt, session.qaHistory),
        );
      } catch (nameErr) {
        console.warn(`[WS] App name generation failed on skip: ${nameErr.message}`);
      }

      if (isPipelineCancelled(session)) return;
      // Persist after plan generated on skip
      persistSession(sessionId);

      sendToSession(session, ws, 'plan-generated', {
        markdown: planMarkdown,
        projectId: session.projectId,
        appName,
      });
      return; // Wait for approve or revise
    } catch (err) {
      console.warn(`[WS] Plan generation failed on skip, falling back: ${err.message}`);
    }
  }

  await startBuildFromQA(ws, session, sessionId, null);
}
