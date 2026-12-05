/**
 * Adaptive prebuild question generation.
 *
 * Produces the single high-value clarifying question the workspace asks
 * before a build starts. Glue chat completions are the fast path; a direct
 * provider call is the fallback, and a curated distinct-question list is the
 * last resort so the user is never left without a prompt.
 */
import { send, broadcast } from '../ws/protocol.js';
import { resolveModel, getContextWindow, DEFAULT_MODEL } from '../providers/registry.js';
import { createProviderClientWithFallback } from '../agent/providers.js';
import { glueGenerateQuestion, isGlueAvailable } from '../glue/glueClient.js';
import { persistSession } from '../agent/sessionManager.js';
import { createLogger } from '../lib/logger.js';
import { resolveGameScaffoldFromPrompt } from '../services/scaffoldResolver.js';
import { scaffoldQuestionContext } from './adaptiveQuestionContext.js';
import { isPipelineCancelled } from '../ws/pipelineCancellation.js';

const log = createLogger('QuestionGeneration');

/** One high-value prebuild question; the build agent can still ask a true blocker mid-build. */
const MIN_QUESTIONS = 1;
const MAX_QUESTIONS = 1;

async function generateQuestionViaProviderFallback(session, questionsPrompt, questionNumber) {
  const modelId = session.model || DEFAULT_MODEL;
  const resolved = resolveModel(modelId);
  const providerId = resolved?.provider || 'unknown';

  if (!resolved?.model?.id || providerId === 'unknown') {
    throw new Error(`No fallback question provider available for model ${modelId}`);
  }

  const provider = createProviderClientWithFallback(providerId);
  let rawText = '';
  let usage = null;

  for await (const chunk of provider.streamChat({
    model: resolved.model.id,
    messages: [{ role: 'user', content: questionsPrompt }],
    maxTokens: 1024,
    temperature: 0.7,
  })) {
    const delta = chunk?.choices?.[0]?.delta;
    if (typeof delta?.content === 'string') rawText += delta.content;
    if (chunk?.usage) usage = chunk.usage;
  }

  log.info(`Q${questionNumber} [${providerId}/provider-fallback] response`, {
    model: resolved.model.id,
    chars: rawText.length,
    preview: rawText.slice(0, 200),
  });

  return { rawText, usage };
}

/**
 * Create a broadcast function for a session that sends to all connected WS clients.
 * Falls back to the original ws if session.wsClients is empty.
 * @param {object} session - SessionEntry
 * @param {import('ws').WebSocket} fallbackWs - Original WS from the request
 * @returns {(type: string, payload?: object) => void}
 */
function sessionBroadcast(session, fallbackWs) {
  // Strip the absolute project directory from all WS payloads so the
  // user never sees host filesystem paths like /home/user/projects/...
  const projectDir = session.projectDir;
  const stripPaths = projectDir
    ? (obj) => JSON.parse(JSON.stringify(obj, (_, v) =>
        typeof v === 'string' ? v.replaceAll(projectDir + '/', '').replaceAll(projectDir, '.') : v
      ))
    : (obj) => obj;

  return (type, payload = {}) => {
    const clean = stripPaths(payload);
    const clients = session.wsClients;
    if (clients && clients.size > 0) {
      broadcast(clients, type, clean);
    } else {
      send(fallbackWs, type, clean);
    }
  };
}

const ADAPTIVE_FALLBACK_QUESTIONS = [
  {
    question: 'What visual style do you prefer for this project?',
    type: 'select',
    options: [
      { id: 'opt1', label: 'Clean & Minimal', description: 'White space, simple typography' },
      { id: 'opt2', label: 'Bold & Colorful', description: 'Vibrant colors, strong contrasts' },
      { id: 'opt3', label: 'Dark & Modern', description: 'Dark backgrounds, neon accents' },
      { id: 'opt4', label: 'Elegant & Professional', description: 'Subtle colors, refined layout' },
    ],
  },
  {
    question: 'Which parts of the first version matter most?',
    type: 'multiselect',
    options: [
      { id: 'opt1', label: 'Core workflow', description: 'Make the main task fast and clear' },
      { id: 'opt2', label: 'Polished UI', description: 'Focus on a refined, memorable interface' },
      { id: 'opt3', label: 'Mobile usability', description: 'Ensure it feels solid on phones first' },
      { id: 'opt4', label: 'Launch-ready content', description: 'Include strong copy, states, and details' },
    ],
  },
  {
    question: 'Who is the main audience for the first release?',
    type: 'select',
    options: [
      { id: 'opt1', label: 'Founders', description: 'People validating or shipping a new product' },
      { id: 'opt2', label: 'Internal team', description: 'A small team using this day to day' },
      { id: 'opt3', label: 'Customers', description: 'External users interacting with the product directly' },
      { id: 'opt4', label: 'Community', description: 'An audience exploring, reading, or participating' },
    ],
  },
  {
    question: 'Which sections or surfaces should the first version include?',
    type: 'multiselect',
    options: [
      { id: 'opt1', label: 'Dashboard', description: 'A central overview with the key information' },
      { id: 'opt2', label: 'Detail views', description: 'Pages for drilling into one item at a time' },
      { id: 'opt3', label: 'Settings', description: 'Controls for preferences, profile, or configuration' },
      { id: 'opt4', label: 'Marketing pages', description: 'Public-facing landing, pricing, or docs screens' },
    ],
  },
];

function normalizeAdaptiveQuestionText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function collectAskedAdaptiveQuestionTexts(session) {
  const asked = new Set();

  for (const entry of session.questionHistory || []) {
    const normalized = normalizeAdaptiveQuestionText(entry?.question?.question);
    if (normalized) asked.add(normalized);
  }

  for (const qa of session.qaHistory || []) {
    const normalized = normalizeAdaptiveQuestionText(qa?.questionText);
    if (normalized) asked.add(normalized);
  }

  return asked;
}

function buildDistinctAdaptiveFallbackQuestion(session, questionNumber, blockedQuestionText = '') {
  const blocked = collectAskedAdaptiveQuestionTexts(session);
  const blockedText = normalizeAdaptiveQuestionText(blockedQuestionText);
  if (blockedText) blocked.add(blockedText);

  const template = ADAPTIVE_FALLBACK_QUESTIONS.find((candidate) => {
    const normalized = normalizeAdaptiveQuestionText(candidate.question);
    return normalized && !blocked.has(normalized);
  });

  if (!template) return null;

  return {
    id: `q${questionNumber}`,
    question: template.question,
    type: template.type,
    options: template.options.map((option) => ({ ...option })),
  };
}

/**
 * Generate the next adaptive question (one at a time).
 * Calls the proxy directly via HTTP — no Codex agent loop needed.
 *
 * @param {object} session - SessionEntry from threadManager
 * @param {WebSocket} ws
 * @returns {Promise<{done: boolean, summary?: string, cancelled?: boolean}>}
 */
export async function generateNextQuestion(session, ws) {
  if (isPipelineCancelled(session)) return { done: false, cancelled: true };
  session.state = 'running';
  const questionNumber = session.questionCount + 1;
  // The draft-to-canonical workspace navigation replaces the initiating
  // socket while question generation is still in flight. Always deliver
  // adaptive planning events to whichever session clients are connected now,
  // with the initiating socket only as a fallback.
  const sendAll = sessionBroadcast(session, ws);

  // One useful preference question is enough for the prebuild flow. Avoid a
  // second model call merely to ask whether planning is complete; genuinely
  // blocking ambiguity remains available through the build agent's ask_user
  // tool after it has inspected the scaffold.
  if (session.questionCount >= MAX_QUESTIONS) {
    session.state = 'idle';
    if (session.sessionId) await persistSession(session.sessionId);
    const summary = `Building project based on ${session.questionCount} answer`;
    sendAll('questions-complete', { summary });
    return { done: true, summary };
  }

  // Build Q&A history context
  let qaContext = '';
  if (session.qaHistory.length > 0) {
    qaContext = `Previous questions and answers:\n${session.qaHistory
      .map(
        (qa, i) =>
          `Q${i + 1}: ${qa.questionText}\nA${i + 1}: ${qa.answer}`
      )
      .join('\n\n')}`;
  }

  // On a game prompt the genre already fixes the skeleton, but session.scaffoldId
  // isn't resolved until after Q&A — so without pre-resolving here the model asks
  // which framework to use and game routing then overrides the answer, meaning the
  // user picks a stack and silently gets a different one.
  const questionScaffoldId = session.scaffoldId
    || await resolveGameScaffoldFromPrompt(session.originalPrompt);
  if (isPipelineCancelled(session)) return { done: false, cancelled: true };
  const scaffoldContext = scaffoldQuestionContext(questionScaffoldId);

  const questionsPrompt = `You are gathering requirements for a web project. The user wants to build:
"${session.originalPrompt}"

${scaffoldContext}

${qaContext}

Ask the single highest-value preference question for this build. Use "select" when the user should pick ONE option, or "multiselect" when multiple options can apply:
   {"done": false, "question": {"id": "q${questionNumber}", "question": "...", "type": "select", "options": [{"id":"opt1","label":"...","description":"..."}]}}
   {"done": false, "question": {"id": "q${questionNumber}", "question": "Which features do you want?", "type": "multiselect", "options": [{"id":"opt1","label":"...","description":"..."}]}}

Rules:
- The platform supports any web technology: vanilla HTML/CSS/JS, React, Vue, Svelte, Next.js, TypeScript, Tailwind, etc.
- When asking about frontend framework/technology, ALWAYS include Next.js (React) as one of the primary options — it's the most popular full-stack framework. Typical options: Vanilla HTML/CSS/JS, React, Vue, Svelte, Next.js (React)
- You MAY ask about preferred tech stack if the project warrants it, but don't force it for simple pages
- NEVER ask about framework, language, rendering mode, or setup when the user's request or starter context already specifies it. Ask about an unresolved workflow, content, or product decision instead.
- Ask only what would materially change the first usable version. Prefer the primary workflow or missing product scope over cosmetic preferences already specified by the user.
- Use "multiselect" for questions where multiple answers make sense (e.g. "Which features?", "Which sections?")
- Use "multiselect" for video category/type questions because creators often support several categories at once.
- Use "select" for questions with mutually exclusive answers (e.g. "Which color scheme?", "Which layout?")
- 2-5 options per question (do NOT include an "Other" option — the UI provides its own)
- Each question should BUILD ON previous answers (adaptive)
- NEVER repeat or rephrase a question already asked — check the Q&A history above
- Respond with ONLY JSON (no markdown, no commentary)`;

  try {
    let rawText = '';
    let usage = null;

    if (isGlueAvailable()) {
      try {
        // ── Fast path: Glue Chat Completions (cheap, low-latency prompt layer) ──
        const result = await glueGenerateQuestion(
          session.originalPrompt,
          session.qaHistory,
          questionNumber,
          questionScaffoldId,
        );
        rawText = result.content || '';
        usage = result.usage;

        log.info(`Q${questionNumber} [glue/direct] response`, { chars: rawText.length, preview: rawText.slice(0, 200) });
      } catch (error) {
        log.warn('Glue question generation failed, falling back to the session model', {
          questionNumber,
          error: error.message,
        });
      }
    }

    if (!rawText.trim()) {
      ({ rawText, usage } = await generateQuestionViaProviderFallback(session, questionsPrompt, questionNumber));
    }

    // Stop can arrive while the question model is in flight. Do not let its
    // late response resurrect a cancelled session as waiting_answer.
    if (isPipelineCancelled(session)) return { done: false, cancelled: true };

    const parsed = extractJson(rawText);

    if (!parsed) {
      console.error('[StreamProcessor] Failed to extract JSON. Full response:', rawText);
      throw new Error('AI response did not contain valid JSON');
    }

    // Send token usage if available
    if (usage) {
      const modelId = session.model || DEFAULT_MODEL;
      sendAll('token-usage', {
        inputTokens: usage.input_tokens || usage.prompt_tokens || 0,
        outputTokens: usage.output_tokens || usage.completion_tokens || 0,
        cachedInputTokens: 0,
        contextWindow: getContextWindow(modelId),
        isEstimated: false,
      });
    }

    // Force at least MIN_QUESTIONS before allowing done
    if (parsed.done && session.questionCount < MIN_QUESTIONS) {
      log.info('AI said done too early, forcing another question');
      parsed.done = false;
      // If AI didn't provide a question, use the next unused fallback.
      if (!parsed.question) {
        parsed.question = buildDistinctAdaptiveFallbackQuestion(session, questionNumber);
      }
    }

    let q = null;
    if (!parsed.done) {
      q = parsed.question;
      if (!q || !q.id || !q.question || !Array.isArray(q.options)) {
        throw new Error('AI returned invalid question structure');
      }

      // Normalize options: some models return stringified JSON objects instead of real objects
      q.options = q.options.map(opt => {
        if (typeof opt === 'string') {
          try { return JSON.parse(opt); } catch { return opt; }
        }
        return opt;
      }).filter(opt =>
        opt && typeof opt === 'object' && typeof opt.label === 'string' && opt.label.trim().length > 0
      );
      if (q.options.length < 2) {
        throw new Error('AI returned fewer than 2 valid options');
      }

      const normalizedQuestionText = normalizeAdaptiveQuestionText(q.question);
      const askedQuestionTexts = collectAskedAdaptiveQuestionTexts(session);
      if (normalizedQuestionText && askedQuestionTexts.has(normalizedQuestionText)) {
        const fallbackQuestion = buildDistinctAdaptiveFallbackQuestion(
          session,
          questionNumber,
          q.question,
        );

        if (fallbackQuestion) {
          log.warn('Replacing duplicate adaptive question', {
            questionNumber,
            duplicateQuestion: q.question,
            replacementQuestion: fallbackQuestion.question,
          });
          q = fallbackQuestion;
        } else {
          log.warn('Duplicate adaptive question with no fallback left; completing planning', {
            questionNumber,
            duplicateQuestion: q.question,
          });
          parsed.done = true;
          parsed.summary =
            parsed.summary ||
            `Building project based on ${session.questionCount} answers`;
        }
      }
    }

    if (parsed.done) {
      // Questions phase complete
      session.state = 'idle';
      if (session.sessionId) await persistSession(session.sessionId);
      if (isPipelineCancelled(session)) {
        if (session.sessionId) await persistSession(session.sessionId);
        return { done: false, cancelled: true };
      }
      sendAll('questions-complete', {
        summary: parsed.summary || 'Starting your build...',
      });
      return { done: true, summary: parsed.summary };
    }

    // Store and send the question
    session.lastQuestion = q;
    session.questionCount++;
    session.questionHistory = Array.isArray(session.questionHistory) ? session.questionHistory : [];
    session.questionHistory = session.questionHistory.filter(
      (entry) => Number(entry?.questionNumber || 0) < session.questionCount
    );
    session.questionHistory.push({
      questionNumber: session.questionCount,
      question: q,
      selectedAnswer: [],
    });

    session.state = 'waiting_answer';
    if (session.sessionId) await persistSession(session.sessionId);
    if (isPipelineCancelled(session)) {
      if (session.sessionId) await persistSession(session.sessionId);
      return { done: false, cancelled: true };
    }
    sendAll('interactive-question', {
      questionNumber: session.questionCount,
      canFinish: session.questionCount >= 1,
      data: {
        context:
          session.questionCount === 1
            ? `Let's plan your project: "${session.originalPrompt}"`
            : `Question ${session.questionCount} — adapting to your preferences`,
        question: q,
      },
    });

    return { done: false };
  } catch (error) {
    if (isPipelineCancelled(session)) return { done: false, cancelled: true };
    const fallbackQuestion = buildDistinctAdaptiveFallbackQuestion(
      session,
      questionNumber,
    );

    if (fallbackQuestion) {
      log.warn('Question generation failed; using local adaptive fallback', {
        questionNumber,
        error: error.message,
        fallbackQuestion: fallbackQuestion.question,
      });

      session.lastQuestion = fallbackQuestion;
      session.questionCount++;
      session.questionHistory = Array.isArray(session.questionHistory) ? session.questionHistory : [];
      session.questionHistory = session.questionHistory.filter(
        (entry) => Number(entry?.questionNumber || 0) < session.questionCount
      );
      session.questionHistory.push({
        questionNumber: session.questionCount,
        question: fallbackQuestion,
        selectedAnswer: [],
      });

      session.state = 'waiting_answer';
      if (session.sessionId) await persistSession(session.sessionId);
      if (isPipelineCancelled(session)) {
        if (session.sessionId) await persistSession(session.sessionId);
        return { done: false, cancelled: true };
      }
      sendAll('interactive-question', {
        questionNumber: session.questionCount,
        canFinish: session.questionCount >= 1,
        data: {
          context:
            session.questionCount === 1
              ? `Let's plan your project: "${session.originalPrompt}"`
              : `Question ${session.questionCount} — adapting to your preferences`,
          question: fallbackQuestion,
        },
      });

      return { done: false };
    }

    session.state = 'idle';
    console.error('[StreamProcessor] Question generation failed:', error.message);
    sendAll('error', { message: `Failed to generate question: ${error.message}` });
    throw error;
  }
}

/**
 * Extract JSON from a model response that may contain markdown fences or surrounding text.
 */
function extractJson(text) {
  // Try direct parse first
  try {
    return JSON.parse(text.trim());
  } catch {
    // continue
  }

  // Try extracting from markdown code fence
  const fenceMatch = text.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
  if (fenceMatch) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // continue
    }
  }

  // Try finding first { to last }
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    try {
      return JSON.parse(text.slice(firstBrace, lastBrace + 1));
    } catch {
      // continue
    }
  }

  // Truncated JSON recovery: try closing open braces/brackets
  if (firstBrace !== -1) {
    let truncated = text.slice(firstBrace).trim();
    // Count unclosed braces/brackets and append closers
    let openBraces = 0, openBrackets = 0;
    for (const ch of truncated) {
      if (ch === '{') openBraces++;
      else if (ch === '}') openBraces--;
      else if (ch === '[') openBrackets++;
      else if (ch === ']') openBrackets--;
    }
    for (let i = 0; i < openBrackets; i++) truncated += ']';
    for (let i = 0; i < openBraces; i++) truncated += '}';
    try {
      return JSON.parse(truncated);
    } catch {
      // give up
    }
  }

  return null;
}
