/**
 * Glue Client — LLM layer for questions, classification, summaries, and acks.
 *
 * Three tiers:
 *   GENIUS_MODEL — highest-stakes creative work (plan generation, plan revision)
 *   SMART_MODEL  — decisions that affect build outcome (routing, classification, file selection)
 *   FAST_MODEL   — presentation only (acks, summaries, narration, names)
 *
 * Calls an OpenAI-compatible Chat Completions API directly.
 * Env vars are "GLUE_" prefixed so provider routing stays deployment-configurable.
 */

import { createLogger } from '../lib/logger.js';
import { scaffoldPlanContext } from '../services/scaffoldPlanContext.js';
import { scaffoldQuestionContext } from '../codex/adaptiveQuestionContext.js';

const log = createLogger('Glue');

const GLUE_BASE_URL = process.env.GLUE_BASE_URL || 'https://api.cerebras.ai/v1/chat/completions';
const GLUE_FALLBACK_URL = process.env.GLUE_FALLBACK_URL || 'https://api.groq.com/openai/v1/chat/completions';
// Keep the existing SECONDARY names as deployment-compatible aliases while
// routing the audited-working Moonshot endpoint first.
const GLUE_MOONSHOT_URL = process.env.GLUE_SECONDARY_URL || 'https://api.moonshot.ai/v1/chat/completions';
const GLUE_MOONSHOT_MODEL = process.env.GLUE_SECONDARY_MODEL || 'kimi-k2.7-code';
const GENIUS_MODEL = process.env.GLUE_GENIUS_MODEL || 'zai-glm-4.7';
const SMART_MODEL = process.env.GLUE_SMART_MODEL || 'gpt-oss-120b';
const FAST_MODEL = process.env.GLUE_FAST_MODEL || 'gpt-oss-120b';
// The budget includes hidden reasoning, not just the short visible update.
const NARRATION_MAX_TOKENS = 512;
// Plan generation/revision defaults to the SMART tier, not GENIUS: the GLM
// reasoning model spends seconds emitting thinking tokens per plan, and the
// plan is a short spec — gpt-oss-120b at low effort on Cerebras produces it
// far faster with negligible quality loss. Override via GLUE_PLAN_MODEL.
// Deliberately NOT the 8B FAST_MODEL — the plan is the build blueprint the
// frontier model follows, and an 8B spec measurably degrades build quality.
const PLAN_MODEL = process.env.GLUE_PLAN_MODEL || SMART_MODEL;

/**
 * Resolve the API key matching an endpoint URL's host, so glue can target
 * Fireworks / Cerebras / Groq without key precedence fighting the base URL.
 * (Points the right key at the right provider when GLUE_BASE_URL changes.)
 */
function glueKeyForUrl(url) {
  const u = String(url || '');
  if (u.includes('fireworks.ai')) return process.env.FIREWORKS_API_KEY;
  if (u.includes('cerebras.ai')) return process.env.CEREBRAS_API_KEY;
  if (u.includes('groq.com')) return process.env.GROQ_API_KEY || process.env.GLUE_API_KEY;
  if (u.includes('moonshot.ai')) return process.env.MOONSHOT_API_KEY;
  if (u.includes('api.z.ai') || u.includes('bigmodel.cn')) return process.env.ZHIPU_API_KEY;
  return process.env.GLUE_API_KEY || process.env.CEREBRAS_API_KEY;
}

function requestBodyForEndpoint(body, url) {
  const u = String(url || '');
  if (u.includes('api.z.ai') || u.includes('bigmodel.cn')) {
    return {
      ...body,
      // GLM 5.x otherwise spends short glue budgets entirely on hidden
      // reasoning and can return an empty visible response.
      thinking: { type: 'disabled' },
    };
  }
  return body;
}

function glueEndpointsForModel(resolvedModel) {
  const candidates = [
    {
      url: GLUE_MOONSHOT_URL,
      key: glueKeyForUrl(GLUE_MOONSHOT_URL),
      label: 'primary',
      model: GLUE_MOONSHOT_URL.includes('moonshot.ai')
        ? GLUE_MOONSHOT_MODEL
        : resolvedModel,
    },
    {
      url: GLUE_BASE_URL,
      key: glueKeyForUrl(GLUE_BASE_URL),
      label: 'fallback',
      model: resolvedModel,
    },
    {
      url: GLUE_FALLBACK_URL,
      key: glueKeyForUrl(GLUE_FALLBACK_URL),
      label: 'secondary',
      model: resolvedModel,
    },
  ];

  return candidates.filter((candidate, index) => (
    candidate.key
    && candidates.findIndex((other) => (
      other.url === candidate.url && other.key === candidate.key
    )) === index
  ));
}

/**
 * Platform identity — injected into user-facing prompts so every model
 * knows who it is, where it lives, and what the user experience should be.
 */
const CODEBASE_IDENTITY = `You are codebase — an AI app builder where founders, creators, and aspiring builders describe what they want and AI builds it. Users are on a live platform at codebase. They see a chat interface on the left and a live preview of their app on the right. You are the voice they interact with — be confident, knowledgeable, and helpful. This is a production product, not a demo.`;

const CODEBASE_IDENTITY_SHORT = `You are codebase, an AI app builder. Users describe what they want and you build it.`;

/** Build identity string that includes the user's selected model name */
function codebaseIdentityWithModel(modelId) {
  if (!modelId) return CODEBASE_IDENTITY;
  return `${CODEBASE_IDENTITY} You are powered by ${modelId}.`;
}
function codebaseShortWithModel(modelId) {
  if (!modelId) return CODEBASE_IDENTITY_SHORT;
  return `${CODEBASE_IDENTITY_SHORT} You are powered by ${modelId}.`;
}

/** Strip wrapping quotes that LLMs sometimes add to short responses */
function stripQuotes(s) {
  if (s.length >= 2 && ((s[0] === '"' && s[s.length - 1] === '"') || (s[0] === '\'' && s[s.length - 1] === '\''))) {
    return s.slice(1, -1);
  }
  return s;
}

/**
 * HTTP statuses where the request should fall through to the next
 * endpoint (different provider, different key) rather than fail
 * immediately. Auth (401), quota (402, 429), permissions (403), and
 * transient timing/server errors all count — the fallback may succeed
 * where the primary won't. A 404 is also provider-specific in practice:
 * retired or differently-namespaced models should not prevent a fallback
 * endpoint with its own model override from being tried.
 */
function shouldFalloverStatus(status) {
  if (status >= 500) return true;
  return status === 401 || status === 402 || status === 403 || status === 404
      || status === 408 || status === 425 || status === 429;
}

function isProviderBillingFailure(status, body) {
  return status === 400
    && /(organization.{0,40}(restricted|delinquent)|overdue|billing|payment)/i.test(body);
}

/** Retry with exponential backoff for transient failures */
const MAX_RETRIES = 3;
const RETRY_BASE_MS = 500;

async function withRetry(fn, label = 'API call') {
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const isRetryable = err.message?.includes('429') || err.message?.includes('503') || err.message?.includes('502') || err.message?.includes('ECONNRESET') || err.message?.includes('ETIMEDOUT') || err.message?.includes('output_parse_failed');
      if (!isRetryable || attempt === MAX_RETRIES) throw err;
      const delay = RETRY_BASE_MS * Math.pow(2, attempt);
      console.warn(`[Glue] ${label} attempt ${attempt + 1} failed (${err.message}), retrying in ${delay}ms`);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
}

/**
 * Check if Glue LLM layer is available (API key configured).
 */
export function isGlueAvailable() {
  return !!(
    process.env.CEREBRAS_API_KEY
    || process.env.GLUE_API_KEY
    || process.env.GROQ_API_KEY
    || process.env.MOONSHOT_API_KEY
    || process.env.ZHIPU_API_KEY
  );
}

/**
 * Low-level Chat Completions call to the Glue LLM layer.
 * @returns {{ content: string, usage: object }}
 */
export async function glueChat(messages, { model, maxTokens = 1024, temperature = 0.7, reasoningEffort, responseFormat, accept } = {}) {
  const resolvedModel = model || FAST_MODEL;
  const endpoints = glueEndpointsForModel(resolvedModel);
  if (endpoints.length === 0) {
    throw new Error('No Glue API key configured (FIREWORKS_API_KEY, CEREBRAS_API_KEY, GLUE_API_KEY, GROQ_API_KEY, or MOONSHOT_API_KEY)');
  }

  const isOssModel = resolvedModel.includes('gpt-oss');

  const baseBody = {
    model: resolvedModel,
    messages,
    max_tokens: isOssModel ? Math.max(maxTokens, 100) : maxTokens,
    temperature,
  };

  const effort = reasoningEffort || (isOssModel ? 'low' : undefined);
  if (effort) {
    baseBody.reasoning_effort = effort;
  }

  if (responseFormat) {
    baseBody.response_format = responseFormat;
  }

  return withRetry(async () => {
    let lastError;
    for (const ep of endpoints) {
      try {
        const body = {
          ...baseBody,
          model: ep.model,
          // Kimi K2.7 Code rejects every other temperature value.
          temperature: ep.url.includes('moonshot.ai') ? 1 : baseBody.temperature,
        };
        if (!ep.model.includes('gpt-oss')) {
          delete body.reasoning_effort;
        }
        const resp = await fetch(ep.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${ep.key}`,
          },
          body: JSON.stringify(requestBodyForEndpoint(body, ep.url)),
          signal: AbortSignal.timeout(30000),
        });

        if (!resp.ok) {
          const errText = await resp.text();
          const err = new Error(`Glue API (${ep.label}) ${resp.status}: ${errText}`);
          if (shouldFalloverStatus(resp.status) || isProviderBillingFailure(resp.status, errText)) {
            log.warn(`Glue ${ep.label} failed (${resp.status}), trying next`, { status: resp.status });
            lastError = err;
            continue;
          }
          throw err;
        }

        const data = await resp.json();
        const choice = data.choices?.[0];
        const content = choice?.message?.content || '';

        // Callers with a strict answer shape (the scaffold router's JSON)
        // treat an unusable 200 like a failed provider: the next endpoint
        // may well answer properly.
        if (typeof accept === 'function' && !accept(content)) {
          log.warn(`Glue ${ep.label} reply rejected by caller, trying next`, {
            model: ep.model,
            reply: content.slice(0, 200),
          });
          lastError = new Error(`Glue ${ep.label} returned an unusable reply: ${JSON.stringify(content.slice(0, 120))}`);
          continue;
        }

        return {
          content,
          usage: data.usage || {},
        };
      } catch (err) {
        if (err.name === 'AbortError' || err.name === 'TimeoutError' || err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT') {
          log.warn(`Glue ${ep.label} timed out / unreachable, trying next`, { error: err.message });
          lastError = err;
          continue;
        }
        throw err;
      }
    }
    throw lastError || new Error('All Glue endpoints failed');
  }, `glueChat(${model || FAST_MODEL})`);
}

/**
 * Generate the next adaptive question via SMART_MODEL.
 * Returns parsed JSON: { done, question?, summary? }
 */
export async function glueGenerateQuestion(projectPrompt, qaHistory, questionNumber, scaffoldId) {
  let qaContext = '';
  if (qaHistory.length > 0) {
    qaContext = `Previous questions and answers:\n${qaHistory
      .map((qa, i) => `Q${i + 1}: ${qa.questionText}\nA${i + 1}: ${qa.answer}`)
      .join('\n\n')}`;
  }

  const systemPrompt = `${CODEBASE_IDENTITY_SHORT} You generate requirements questions to understand what the user wants before building. Respond with ONLY valid JSON, no markdown fences, no commentary.`;
  const scaffoldContext = scaffoldQuestionContext(scaffoldId);

  const userPrompt = `The user wants to build: "${projectPrompt}"

${scaffoldContext}

${qaContext}

Ask the single highest-value preference question for this build. Use "select" when the user should pick ONE option, or "multiselect" when multiple options can apply:
   {"done": false, "question": {"id": "q${questionNumber}", "question": "...", "type": "select", "options": [{"id":"opt1","label":"...","description":"..."}]}}
   {"done": false, "question": {"id": "q${questionNumber}", "question": "Which features do you want?", "type": "multiselect", "options": [{"id":"opt1","label":"...","description":"..."}]}}

Rules:
- The platform supports any web technology: vanilla HTML/CSS/JS, React, Vue, Svelte, Next.js, TypeScript, Tailwind, etc.
- When asking about frontend framework/technology, ALWAYS include Next.js (React) as one of the primary options — it's the most popular full-stack framework. Typical options: Vanilla HTML/CSS/JS, React, Vue, Svelte, Next.js (React)
- You MAY ask about preferred frontend tech stack if the project warrants it (e.g. complex apps), but don't force it for simple pages
- NEVER ask about framework, language, rendering mode, or setup when the user's request or starter context already specifies it. Ask about an unresolved workflow, content, or product decision instead.
- NEVER ask about backend / database / storage / auth provider choice. The platform has a built-in backend (SQLite-backed records API) that the AI provisions automatically when the build needs persistence. The user does not need to choose between Postgres, Mongo, Firebase, Supabase, etc. — those are not options. Ask about WHAT to persist (todos, posts, comments, etc.) only as part of the feature/content questions.
- Ask only what would materially change the first usable version. Prefer the primary workflow or missing product scope over cosmetic preferences already specified by the user.
- Use "multiselect" for questions where multiple answers make sense (e.g. "Which features?", "Which sections?")
- Use "multiselect" for video category/type questions because creators often support several categories at once.
- Use "select" for questions with mutually exclusive answers (e.g. "Which color scheme?", "Which layout?")
- 2-5 options per question (do NOT include an "Other" option — the UI provides its own)
- Each option MUST be a JSON object with non-empty "id", "label", and "description" strings. Never use empty strings or null.
- Each question should BUILD ON previous answers (adaptive)
- NEVER repeat or rephrase a question already asked — check the Q&A history above
- Respond with ONLY valid JSON — no trailing commas, no extra quotes, no strings where objects should be`;

  const start = Date.now();
  let content, usage;

  try {
    // Try with JSON response format first (faster, more reliable when supported)
    ({ content, usage } = await glueChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      { model: SMART_MODEL, maxTokens: 1024, temperature: 0.7, responseFormat: { type: 'json_object' } }
    ));
  } catch (err) {
    // Some models don't support json_object mode — retry without it
    if (err.message.includes('400') || err.message.includes('json') || err.message.includes('JSON')) {
      log.warn(`JSON mode failed for ${SMART_MODEL}, retrying without responseFormat`, { error: err.message });
      ({ content, usage } = await glueChat(
        [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        { model: SMART_MODEL, maxTokens: 1024, temperature: 0.7 }
      ));
    } else {
      throw err;
    }
  }
  const elapsed = Date.now() - start;

  log.info(`Question Q${questionNumber} generated`, { elapsed, model: SMART_MODEL });

  return { content, usage };
}

/**
 * Generate a short acknowledgment of the user's answer via Llama 8B.
 * Returns a 1-sentence string like "Minimalist — clean and focused, got it."
 */
export async function glueAcknowledge(questionText, answerText) {
  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `${CODEBASE_IDENTITY_SHORT} You're acknowledging the user's design choice like a friendly collaborator. Reply in 1 short sentence (under 20 words). Use "I" or "we" or address them directly — e.g., "Nice pick — that'll feel snappier.", "Got it, going with the wider hero.", "Smart call." No questions, no emojis.`,
      },
      {
        role: 'user',
        content: `Question: ${questionText}\nAnswer: ${answerText}`,
      },
    ],
    { model: FAST_MODEL, maxTokens: 50, temperature: 0.8 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Acknowledgment', { elapsed, result });

  return result;
}

/**
 * Generate a short follow-up build completion summary via Llama 8B.
 * Returns a one-liner like "Updated the header layout and color scheme".
 */
export async function glueFollowUpSummary(userRequest, filesChanged) {
  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `Summarize what you just did in 1 short sentence (under 18 words). First-person past, conversational. e.g., "Tightened the header and dropped a scroll-to-top button.", "Made the cards collapse on mobile." No emojis, no quotes.`,
      },
      {
        role: 'user',
        content: `User asked: "${userRequest}"\nFiles changed: ${filesChanged}`,
      },
    ],
    { model: FAST_MODEL, maxTokens: 40, temperature: 0.5 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Follow-up summary', { elapsed, result });

  return result;
}

/**
 * Generate a short feedback acknowledgment — no action, just a warm reply.
 * Used when the user says "looks good", "nice job", etc.
 */
export async function glueFeedbackReply(userMessage, { appName, convoSummary } = {}) {
  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `${CODEBASE_IDENTITY_SHORT} The user is commenting on their project${appName ? ` "${appName}"` : ''}. They're giving feedback, NOT asking for changes. Reply in 1 short sentence (under 15 words). Be warm and casual. Do NOT promise to do any work or make changes. No emojis.${convoSummary ? `\n\nContext:\n${convoSummary}` : ''}

Examples:
"looks good" → "Glad you like how it turned out."
"thanks" → "Happy to help."
"it looks nice" → "Appreciate that — it came together well."
"good job" → "Thanks, glad it meets your expectations."`,
      },
      {
        role: 'user',
        content: userMessage,
      },
    ],
    { model: FAST_MODEL, maxTokens: 30, temperature: 0.7 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Feedback reply', { elapsed, result });
  return result;
}

/**
 * Generate a conversational reply for casual mid-project chat.
 * Used when the user says "hi", "thanks", "what can you do?", etc.
 * Knows about the project but isn't constrained to project feedback.
 */
export async function glueConversationalReply(userMessage, { appName, convoSummary, chatHistory, modelId } = {}) {
  const context = [
    appName ? `The user is working on a project called "${appName}".` : 'The user is working on a web project.',
    convoSummary ? `\n${convoSummary}` : '',
  ].filter(Boolean).join('\n');

  // Build messages array with recent chat history for multi-turn context
  const messages = [
    {
      role: 'system',
      content: `${codebaseShortWithModel(modelId)} The user is chatting with you — they might be greeting you, thanking you, asking what you can do, or making small talk. Reply naturally in 1-2 short sentences. Be warm and conversational. If they seem like they might want to make changes to their project, nudge them to describe what they'd like. No emojis. NEVER say you are ChatGPT, GPT, or any other product. You are codebase.

${context}

Examples:
"hi" → "Hey! What are we building?"
"thanks" → "No problem — let me know if you want to tweak anything."
"what can you do?" → "I build web apps, games, dashboards — whatever you describe. What do you have in mind?"
"yo" → "Hey! What's on your mind?"
"who are you?" → "I'm codebase — describe what you want built and I'll make it happen."`,
    },
  ];
  // Include recent chat history (last 6 exchanges) so model has conversational context
  if (Array.isArray(chatHistory) && chatHistory.length > 1) {
    const recent = chatHistory.slice(-6, -1); // exclude the current message (last item)
    for (const m of recent) {
      messages.push({ role: m.role, content: m.content });
    }
  }
  messages.push({ role: 'user', content: userMessage });

  const start = Date.now();
  const { content } = await glueChat(
    messages,
    { model: FAST_MODEL, maxTokens: 50, temperature: 0.8 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Conversational reply', { elapsed, result });
  return result;
}

/**
 * Intent gate for brand-new sessions: is this message a build request or
 * just conversation? One FAST_MODEL round trip that classifies AND, for
 * chat, produces the reply — so "hi" costs one cheap call instead of a
 * project + Q&A pipeline. Callers MUST fail open to build on any error so
 * a glue outage degrades to today's behavior, never to a dead chat.
 *
 * @returns {Promise<{intent: 'build'} | {intent: 'chat', reply: string}>}
 */
export async function glueIntentGate(userMessage, { chatHistory, modelId } = {}) {
  const messages = [
    {
      role: 'system',
      content: `${codebaseShortWithModel(modelId)} Decide whether the user's message is a request to BUILD or MODIFY an app/website/game, or just conversation (greeting, thanks, small talk, questions about what you can do or who you are).

If it is a build/modify request — even a vague one like "make me something cool" — reply with exactly:
BUILD

IMPORTANT: questions ABOUT your abilities are conversation, not build requests. "what can you make?", "what can you build?", "can you make games?" are the user asking about you — answer them (CHAT). Only classify BUILD when the user is asking you to create a specific thing for them.

Otherwise reply with:
CHAT: <your reply>
where <your reply> is 1-2 short, warm sentences. If they seem curious, nudge them to describe what they'd like built. No emojis. NEVER say you are ChatGPT, GPT, or any other product. You are codebase.

Examples:
"hi" → CHAT: Hey! What are we building today?
"thanks" → CHAT: Anytime — describe the next thing you want and I'm on it.
"what can you do?" → CHAT: I build web apps, games, dashboards — whatever you describe. What do you have in mind?
"what can you make?" → CHAT: Pretty much any web app — games, tools, landing pages, dashboards. Describe one and watch.
"can you make games?" → CHAT: Absolutely — describe the game you want and I'll build it.
"a pomodoro timer with dark mode" → BUILD
"make me something cool" → BUILD
"can you build a snake game" → BUILD`,
    },
  ];
  if (Array.isArray(chatHistory) && chatHistory.length > 0) {
    for (const m of chatHistory.slice(-6)) {
      messages.push({ role: m.role, content: m.content });
    }
    // Small models drift toward the conversation and forget the system
    // contract once history is present (observed: "what can you make?"
    // classified BUILD right after a "what are we building?" greeting).
    // Re-anchor the rules adjacent to the decision point.
    messages.push({
      role: 'user',
      content: `Classify ONLY this next message by the rules from your instructions (the chat above is context, not part of the classification): ${JSON.stringify(userMessage)}\nReply with BUILD or CHAT: <reply>.`,
    });
  } else {
    messages.push({ role: 'user', content: userMessage });
  }

  const start = Date.now();
  const { content } = await glueChat(messages, { model: FAST_MODEL, maxTokens: 80, temperature: 0.6 });
  const out = (content || '').trim();
  const elapsed = Date.now() - start;
  if (/^CHAT:/i.test(out)) {
    const reply = stripQuotes(out.replace(/^CHAT:\s*/i, '').trim());
    log.info('Intent gate: chat', { elapsed, replyLength: reply.length });
    return { intent: 'chat', reply };
  }
  // BUILD, or anything unparseable — fail open to the build pipeline.
  log.info('Intent gate: build', { elapsed, raw: out.slice(0, 40) });
  return { intent: 'build' };
}

/**
 * Generate a short, conversational reply when a follow-up build starts.
 * Returns something like "On it — sprucing up the design now."
 */
export async function glueFollowUpAck(userRequest, { appName, plan, fileList, convoSummary } = {}) {
  const context = [
    appName ? `Project: ${appName}` : '',
    plan ? `Plan summary: ${plan.slice(0, 400)}` : '',
    fileList ? `Current files: ${fileList}` : '',
    convoSummary ? `\n${convoSummary}` : '',
  ].filter(Boolean).join('\n');

  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `${CODEBASE_IDENTITY_SHORT} The user just asked you to change something. In 1-2 short sentences (under 30 words), acknowledge the request and say what you're about to look at. First-person OK. e.g., "On it — let me check the hero section.", "Got you, peeking at the contact form now.", "Sure, I'll start with the navigation." No emojis.`,
      },
      {
        role: 'user',
        content: `${context ? context + '\n\n' : ''}User's request: "${userRequest}"`,
      },
    ],
    { model: FAST_MODEL, maxTokens: 50, temperature: 0.8 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Follow-up ack', { elapsed, result });

  return result;
}

/**
 * Translate a natural-language follow-up / bug report into a focused
 * change description before handing off to the frontier build model.
 *
 * Sits between glueClassifyIntent("build") and the frontier call. The
 * frontier still sees the raw user words — this is additive context
 * that names likely target files and, when the request is too vague to
 * act on, surfaces a single clarifying question instead of burning
 * frontier tokens on a guessed build.
 *
 * Returns:
 *   {
 *     interpretation: string,          // ≤25-word restatement
 *     likelyFiles: string[],           // subset of fileList, up to 3
 *     clarificationNeeded: string|null,
 *     confidence: 'high' | 'medium' | 'low'
 *   }
 *
 * On 'low' confidence WITH clarificationNeeded, the caller should ask
 * the user that question instead of triggering a build.
 */
export async function glueInterpretBugReport(userMessage, {
  appName,
  fileList,
  plan,
  recentErrors,
  convoSummary,
  lastFilesChanged,
} = {}) {
  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `${CODEBASE_IDENTITY_SHORT} A user has asked for a change or reported a bug in their project. Your job is to translate their natural-language request into a specific, focused change description for the coding agent that follows. You are NOT making the change yourself — you give the builder a clearer target.

Return JSON with this exact shape:
{
  "interpretation": "<one sentence restating what the user wants, in concrete terms>",
  "likelyFiles": ["<path/from/fileList>", ...],
  "clarificationNeeded": null | "<ONE question if the request is too vague to act on>",
  "confidence": "high" | "medium" | "low"
}

Rules:
- If the user said "the button is ugly" and there's a Header component, likelyFiles is ["src/components/Header.tsx"], interpretation is "Improve the visual styling of the header's button".
- If the user said "it doesn't work" / "fix it" / "site isn't previewing" AND ANY recentErrors text is provided (runtime error OR build failure), the error IS the target — set confidence to "medium", set interpretation to "Investigate and fix the reported error so the preview loads.", and set clarificationNeeded to null. Never ask the user "what's broken?" when you can already see an error.
- Only return clarificationNeeded when the request is truly ambiguous AND no error context is provided. Example: vague "make it better" on a working preview → ask which part.
- If recentErrors mentions a specific file or stack frame, weight that heavily.
- Never invent files not in the provided fileList.
- Keep interpretation under 25 words.
- likelyFiles maximum 3, ordered by likelihood.`,
      },
      {
        role: 'user',
        content: `App: ${appName || 'unknown'}
Files: ${fileList || '(empty)'}
${plan ? `Plan excerpt: ${String(plan).slice(0, 1500)}\n` : ''}${convoSummary ? `Prior conversation: ${convoSummary}\n` : ''}${lastFilesChanged ? `Most recently edited: ${lastFilesChanged.join(', ')}\n` : ''}${recentErrors ? `Recent browser errors:\n${recentErrors}\n` : ''}
User says: "${userMessage}"`,
      },
    ],
    { model: SMART_MODEL, maxTokens: 300, temperature: 0.2, responseFormat: { type: 'json_object' } },
  );
  const elapsed = Date.now() - start;

  try {
    const parsed = JSON.parse(content.trim());
    log.info('Bug interpretation', {
      elapsed,
      confidence: parsed.confidence,
      fileCount: parsed.likelyFiles?.length || 0,
      clarificationNeeded: !!parsed.clarificationNeeded,
    });
    return {
      interpretation: typeof parsed.interpretation === 'string' ? parsed.interpretation : null,
      likelyFiles: Array.isArray(parsed.likelyFiles) ? parsed.likelyFiles.slice(0, 3) : [],
      clarificationNeeded: typeof parsed.clarificationNeeded === 'string' && parsed.clarificationNeeded.trim()
        ? parsed.clarificationNeeded.trim()
        : null,
      confidence: ['high', 'medium', 'low'].includes(parsed.confidence) ? parsed.confidence : 'medium',
    };
  } catch (err) {
    log.warn('Bug interpretation parse failed — skipping', { elapsed, error: err.message });
    return null;
  }
}

/** An API prompt can carry whole spec files; the summary needs the gist. */
function clip(text, max) {
  const value = String(text || '');
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`;
}

/**
 * Generate a conversational build completion message via Llama 8B.
 * Knows what was built/changed and suggests what the user could do next.
 */
export async function glueBuildComplete(originalPrompt, fileList, isFollowUp, userRequest, convoSummary) {
  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: isFollowUp
          ? `${CODEBASE_IDENTITY_SHORT} You just finished updating the user's project. 1-2 sentences that say what you changed, from the change requested and the files changed; you may offer one next step. Warm, first-person, address them directly. e.g., "All yours — the header's sticky with a blur backdrop now. Want me to add a scroll-to-top button next?", "Done! Tightened the spacing and dropped a shadow under the cards. Anything else you'd like me to tweak?" No emojis.`
          : `${CODEBASE_IDENTITY_SHORT} You just finished building the user's project from scratch — they can see the live preview on the right. 2-3 short sentences. Warm, first-person, address them directly: hand it off to them, then suggest 1-2 things they could refine. e.g., "All yours — the dashboard's live with the chart and filters wired up. The contact form validates emails too. Want me to add a date picker, or smooth out the hero gradient?" No emojis.`,
      },
      {
        role: 'user',
        content: `Project: "${clip(originalPrompt, 600)}"\n${isFollowUp ? `Change requested: "${clip(userRequest, 1000)}"\nFiles changed: ` : 'Files: '}${clip(fileList, 400)}${convoSummary ? `\n\n${clip(convoSummary, 400)}` : ''}`,
      },
    ],
    // The answer is a sentence or three; the rest is room for a reasoning
    // model to think. At 80 tokens it could spend them all and answer with
    // nothing, which left follow-ups with the generic fallback line.
    { model: FAST_MODEL, maxTokens: 400, temperature: 0.7 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Build complete msg', { elapsed, result });

  return result;
}

/**
 * Streaming chat completions — yields text deltas as they arrive.
 * Used for narration streaming so the user sees tokens appear live.
 * @param {Array} messages
 * @param {object} opts
 * @param {function} onDelta - Called with each text chunk as it arrives
 * @returns {Promise<string>} Full accumulated text
 */
function visibleNarration(text, streaming = false) {
  // Narration is prose only. Never expose tool tags, arguments or code blocks,
  // including an opener split between SSE chunks.
  const boundary = text.search(/<|&lt;|```/i);
  const prose = boundary < 0 ? text : text.slice(0, boundary);
  return streaming ? prose.replace(/(?:&(?:l(?:t)?)?|`{1,2})$/i, '') : prose;
}

export async function glueChatStream(messages, { model, maxTokens = 256, temperature = 0.7 } = {}, onDelta) {
  const resolvedModel = model || FAST_MODEL;
  const endpoints = glueEndpointsForModel(resolvedModel);
  if (endpoints.length === 0) throw new Error('No Glue API key configured');

  const baseBody = {
    messages,
    max_tokens: maxTokens,
    stream: true,
  };

  let lastError;
  for (const ep of endpoints) {
    try {
      const body = {
        ...baseBody,
        model: ep.model,
        temperature: ep.url.includes('moonshot.ai') ? 1 : temperature,
        ...(ep.model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
      };
      const resp = await fetch(ep.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${ep.key}`,
        },
        body: JSON.stringify(requestBodyForEndpoint(body, ep.url)),
        signal: AbortSignal.timeout(30000),
      });

      if (!resp.ok) {
        const errText = await resp.text();
        lastError = new Error(`Glue stream (${ep.label}) ${resp.status}: ${errText}`);
        if (shouldFalloverStatus(resp.status) || isProviderBillingFailure(resp.status, errText)) continue;
        throw lastError;
      }

      let accumulated = '';
      let emittedLength = 0;
      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const payload = line.slice(6).trim();
          if (payload === '[DONE]') continue;
          try {
            const chunk = JSON.parse(payload);
            const delta = chunk.choices?.[0]?.delta?.content;
            if (delta) {
              accumulated += delta;
              const visible = visibleNarration(accumulated, true);
              if (onDelta && visible.length > emittedLength) onDelta(visible.slice(emittedLength));
              emittedLength = visible.length;
            }
          } catch { /* skip malformed chunks */ }
        }
      }
      const result = stripQuotes(visibleNarration(accumulated).trim());
      if (!result) {
        log.warn(`Glue stream ${ep.label} returned no visible text, trying next`, { model: ep.model });
        lastError = new Error(`Glue stream (${ep.label}) returned no visible text`);
        continue;
      }
      return result;
    } catch (err) {
      if (err.name === 'AbortError' || err.name === 'TimeoutError') {
        lastError = err;
        continue;
      }
      throw err;
    }
  }
  throw lastError || new Error('All Glue endpoints failed');
}

/**
 * Narrate build progress — streams tokens to the caller via onDelta.
 * Called periodically during builds with a log of recent actions.
 * Returns the full narration text once complete.
 *
 * @param {string[]} actionLog
 * @param {object} opts
 * @param {function} [opts.onDelta] - Called with each text chunk as it streams in
 * @returns {Promise<string|null>}
 */
export async function glueNarrate(actionLog, { appName, originalPrompt, isFollowUp, followUpPrompt, onDelta, lastNarration } = {}) {
  if (!actionLog || actionLog.length === 0) return null;

  const fileActions = actionLog
    .filter(a => !a.startsWith('Running:') && a.length > 3)
    .slice(-20);
  if (fileActions.length === 0) return null;

  const actions = fileActions.join('\n');
  const context = [
    originalPrompt ? `Project: "${clip(originalPrompt, 600)}"` : '',
    appName ? `App: ${appName}` : '',
    isFollowUp && followUpPrompt ? `Change requested: "${clip(followUpPrompt, 1000)}"` : '',
  ].filter(Boolean).join('\n');

  const systemPrompt = isFollowUp
    ? `${CODEBASE_IDENTITY_SHORT} Give a brief, plain-language status update on what's being changed. 1-2 sentences max. Be factual and specific about what's actually happening — don't embellish or dramatize. Don't repeat what you already said.

NEVER mention: line numbers, code structure, imports, file names, technical internals.
NEVER use: flowery language, metaphors, or "coming to life" style narration.
Focus on: what's actually being modified and what the user will see differently.
You are an observer, not the builder. The builder already has project tools and source access. Never ask the user for files, permission, or confirmation; never discuss tool syntax or your own reasoning. Report only the supplied activity, not plans you intend to execute.

Examples:
- "Updating the hero section with a new layout and swapping the color scheme to darker tones."
- "Reworking the navigation into a sidebar and adding hover states to the menu items."`
    : `${CODEBASE_IDENTITY_SHORT} Give a brief, plain-language status update on the build progress. 1-2 sentences max. Be factual and specific about what's being built — don't embellish or dramatize. Don't repeat what you already said — describe what's NEW since the last update.

NEVER mention: line numbers, code structure, imports, file names, technical internals.
NEVER use: flowery language, metaphors, or "coming to life" style narration. Don't invent details you can't see in the actions (specific colors, animations, fonts).
Focus on: what's actually being created and what the user will get.
You are an observer, not the builder. The builder already has project tools and source access. Never ask the user for files, permission, or confirmation; never discuss tool syntax or your own reasoning. Report only the supplied activity, not plans you intend to execute.

Examples:
- "Setting up the landing page structure with a hero section, feature cards, and a contact form."
- "Building out the dashboard layout with a sidebar, stats overview, and a data table."`;

  const messages = [
    { role: 'system', content: systemPrompt },
  ];
  if (lastNarration) {
    messages.push({ role: 'assistant', content: lastNarration });
  }
  messages.push({ role: 'user', content: `${context ? context + '\n\n' : ''}Recent builder actions:\n${actions}` });

  const start = Date.now();
  const result = await glueChatStream(
    messages,
    { model: FAST_MODEL, maxTokens: NARRATION_MAX_TOKENS, temperature: 0.4 },
    onDelta
  );
  const elapsed = Date.now() - start;
  log.info('Narration (streamed)', { elapsed, length: result?.length });

  return result;
}

/**
 * Generate an opening narration when the build timeline first appears.
 * Quick, punchy line about what's about to be built — fires immediately.
 */
export async function glueOpeningNarration({ appName, originalPrompt, isFollowUp, followUpPrompt } = {}) {
  const name = appName ? ` (${appName})` : '';

  const systemPrompt = isFollowUp
    ? `${CODEBASE_IDENTITY_SHORT} Write a single short, plain opening line (under 15 words) about what change is being made. Be direct and factual. No emojis. No quotes. No hype. You narrate status; you do not execute the task. Do not ask for files or confirmation, discuss tools, or expose reasoning.

Examples:
- "Updating the color scheme and reworking the hero layout"
- "Replacing the navbar with a sidebar navigation"
- "Fixing the contact form and adjusting the grid layout"
- "Adding dark mode support"`
    : `${CODEBASE_IDENTITY_SHORT} Write a single short, plain opening line (under 15 words) about what's being built. Be direct and factual. No emojis. No quotes. No hype. You narrate status; you do not execute the task. Do not ask for files or confirmation, discuss tools, or expose reasoning.

Examples:
- "Building a todo app with local storage and dark mode"
- "Setting up a portfolio site with a contact form"
- "Creating a dashboard with stats and a data table"`;

  const userContent = isFollowUp
    ? `Existing project: "${clip(originalPrompt || 'a web app', 600)}"${name}\nUser's change request: "${clip(followUpPrompt || 'changes requested', 1000)}"`
    : `Building: "${clip(originalPrompt || 'a new app', 600)}"${name}`;

  try {
    const { content } = await glueChat(
      [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      { model: FAST_MODEL, maxTokens: NARRATION_MAX_TOKENS, temperature: 0.4, accept: (content) => visibleNarration(content).trim().length > 0 }
    );
    const result = stripQuotes(visibleNarration(content).trim());
    log.info('Opening narration', { result });
    return result;
  } catch (err) {
    console.warn('[Glue] Opening narration failed:', err.message);
    return null;
  }
}

/**
 * Classify a follow-up message intent.
 * Returns: "build" | "question" | "feedback" | "chat".
 * Uses SMART_MODEL for accuracy — outcome-affecting decision.
 */
export async function glueClassifyIntent(userMessage, { appName, plan, fileList, convoSummary } = {}) {
  const context = [
    appName ? `App: ${appName}` : '',
    fileList ? `Files: ${fileList}` : '',
    convoSummary ? `\n${convoSummary}` : '',
  ].filter(Boolean).join('\n');

  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `Classify the user's message into exactly ONE category. Respond with ONLY the word.

IMPORTANT: If the user wants ANY change to their project, even vague ones, classify as "build". When in doubt between build and other categories, choose "build".

Categories:
- "build" — wants to change, add, fix, update, improve, or remove anything in the code
- "question" — asking about the project, how something works, or what was built
- "feedback" — positive opinions about the project with no request for change (e.g. "looks great", "nice work", "love the design")
- "chat" — greetings, casual conversation, off-topic, general questions not about this project (e.g. "hi", "hey what's up", "thanks", "tell me a joke", "what can you do?")

Examples:
"make the header blue" → build
"add a contact form" → build
"can you change it?" → build
"I don't like the font" → build
"make it look nicer" → build
"can u improve the design" → build
"it looks bad fix it" → build
"tweak the colors" → build
"it needs work" → build
"it says failed to load assets" → build
"there's an error in the console" → build
"the page is blank" → build
"nothing works" → build
"it crashed" → build
"assets not loading" → build
"it shows game over immediately" → build
"what color is the background?" → question
"how does the nav work?" → question
"looks great!" → feedback
"nice job" → feedback
"love the design" → feedback
"hi" → chat
"hey" → chat
"hello" → chat
"what's up" → chat
"thanks" → chat
"thank you" → chat
"yo" → chat
"what can you do?" → chat
"who are you?" → chat`,
      },
      {
        role: 'user',
        content: `${context ? context + '\n\n' : ''}Message: "${userMessage}"`,
      },
    ],
    { model: SMART_MODEL, maxTokens: 5, temperature: 0 }
  );
  const elapsed = Date.now() - start;
  const intent = content.trim().toLowerCase().replace(/[^a-z]/g, '');
  const valid = ['build', 'question', 'feedback', 'chat'].includes(intent) ? intent : 'build';
  log.info('Intent classified', { elapsed, input: userMessage.slice(0, 50), intent: valid });
  return valid;
}

/**
 * Conversational front-door router for first-time messages.
 * Decides whether the user wants to chat or build, and refines the build
 * instruction when routing to build.
 *
 * @param {string} userMessage - The user's raw message
 * @param {Array<{role: string, content: string}>} chatHistory - Recent chat history (capped to last 10)
 * @returns {{ action: "build"|"chat", buildInstruction: string|null, reply: string|null }}
 */
export async function glueChatRouter(userMessage, chatHistory = [], { modelId } = {}) {
  const recentHistory = chatHistory.slice(-10);
  const historyBlock = recentHistory.length > 0
    ? `\nConversation so far:\n${recentHistory.map(m => `${m.role}: ${m.content}`).join('\n')}\n`
    : '';

  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `${codebaseIdentityWithModel(modelId)} Your job is to determine what the user wants and respond appropriately. Respond with ONLY valid JSON, no markdown fences. NEVER say you are ChatGPT, GPT, or any other product. You are codebase.

If the user is greeting you, asking a question, chatting casually, or being vague — reply conversationally and set action to "chat".
If the user has a clear build request (wants a website, app, game, or specific project built) — set action to "build" and write a refined, specific buildInstruction.

Response format:
{"action": "chat", "reply": "your friendly response here", "buildInstruction": null}
OR
{"action": "build", "reply": "brief, warm acknowledgment of what you're about to build", "buildInstruction": "refined description of what to build"}

IMPORTANT: ALWAYS include a reply, even for build actions. The reply is shown to the user before the build starts. It should acknowledge what they asked for in a warm, brief way (1 sentence). Examples:
- "A kanban board with drag and drop — let me get started on that."
- "Cool, a portfolio site with a dark theme. I have a few questions first."
- "A multiplayer snake game — sounds fun. Let me figure out the details."

Rules:
- Greetings ("hey", "hi", "hello", "what's up") → chat
- Questions about you or your capabilities → chat, and let them know you can build web apps, games, tools — whatever they describe
- Vague statements ("I want something cool", "help me") → chat, ask what they'd like to build
- Clear build requests ("build me a todo app", "make a snake game", "create a portfolio") → build
- If prior conversation provides enough context for a build, route to build with a refined instruction that incorporates the conversation context
- When in doubt, choose "chat" — it's better to ask than to assume
- Keep chat replies short (1-2 sentences), warm, and natural. No emojis.
- buildInstruction should be specific and actionable, incorporating any details from the conversation`,
      },
      {
        role: 'user',
        content: `${historyBlock}User's latest message: "${userMessage}"`,
      },
    ],
    { model: SMART_MODEL, maxTokens: 300, temperature: 0.5, responseFormat: { type: 'json_object' } }
  );
  const elapsed = Date.now() - start;

  // Parse JSON response
  let parsed;
  try {
    parsed = JSON.parse(content.trim());
  } catch {
    // Regex fallback: try to extract JSON from response
    const match = content.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        parsed = JSON.parse(match[0]);
      } catch {
        // Ultimate fallback: treat as build to avoid blocking the user
        console.warn(`[Glue] ChatRouter JSON parse failed, falling back to build`);
        parsed = { action: 'build', buildInstruction: userMessage, reply: null };
      }
    } else {
      parsed = { action: 'build', buildInstruction: userMessage, reply: null };
    }
  }

  const action = parsed.action === 'chat' ? 'chat' : 'build';
  const result = {
    action,
    buildInstruction: action === 'build' ? (parsed.buildInstruction || userMessage) : null,
    reply: action === 'chat' ? (parsed.reply || null) : null,
  };

  log.info('ChatRouter', { elapsed, input: userMessage.slice(0, 50), action: result.action });
  return result;
}

/**
 * Answer a question about the user's project without triggering a build.
 * Has full context: plan, file list, original prompt.
 */
export async function glueAnswerQuestion(userQuestion, { appName, plan, fileList, originalPrompt, convoSummary } = {}) {
  const context = [
    originalPrompt ? `Project: "${originalPrompt}"` : '',
    appName ? `App name: ${appName}` : '',
    plan ? `Plan:\n${plan.slice(0, 1500)}` : '',
    fileList ? `Files: ${fileList}` : '',
    convoSummary ? `\n${convoSummary}` : '',
  ].filter(Boolean).join('\n');

  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `${CODEBASE_IDENTITY_SHORT} Answer the user's question about their project based on the context provided. Be concise (2-4 sentences max). If the question is about something you can't know (like runtime behavior), say so honestly. If they seem to want a change, suggest they describe what they'd like changed. No emojis.`,
      },
      {
        role: 'user',
        content: `${context}\n\nQuestion: "${userQuestion}"`,
      },
    ],
    { model: SMART_MODEL, maxTokens: 150, temperature: 0.5 }
  );
  const elapsed = Date.now() - start;
  const result = stripQuotes(content.trim());
  log.info('Question answered', { elapsed });
  return result;
}

/**
 * Generate a short, lowercase-hyphenated app name from the prompt and Q&A history.
 * Uses FAST_MODEL for speed. Returns something like "retro-snake-game".
 */
export async function glueGenerateAppName(originalPrompt, qaHistory) {
  const qaSnippet = qaHistory
    .slice(0, 3)
    .map((qa) => `${qa.questionText}: ${qa.answer}`)
    .join('\n');

  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content:
          'You name web apps. Respond with ONLY a lowercase-hyphenated name (2-4 words, no quotes, no explanation). Examples: retro-snake-game, minimal-portfolio, weather-dashboard, neon-todo-app',
      },
      {
        role: 'user',
        content: `App idea: "${originalPrompt}"\n${qaSnippet}`,
      },
    ],
    { model: FAST_MODEL, maxTokens: 20, temperature: 0.7 }
  );
  const elapsed = Date.now() - start;

  // Sanitize: enforce lowercase-hyphens, max 4 words
  const name = content
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .split('-')
    .slice(0, 6)
    .join('-');

  log.info('App name generated', { elapsed, name });
  return name || 'untitled-app';
}

/**
 * Generate a structured project plan from Q&A history via PLAN_MODEL (SMART tier by default).
 * This is the highest-impact glue function — the plan becomes the build blueprint.
 * Returns markdown string with sections: Project Overview, Key Features, Design & Layout, etc.
 */
export async function glueGeneratePlan(originalPrompt, qaHistory, scaffoldId) {
  const qaText = qaHistory
    .map((qa, i) => `Q${i + 1}: ${qa.questionText}\nA${i + 1}: ${qa.answer}`)
    .join('\n\n');

  // The starter is resolved before planning, so the plan can be written FOR it.
  // Without this the plan proposed its own stack and file tree, the user
  // approved it, and the build engine then cloned something else entirely.
  const scaffoldBlock = await scaffoldPlanContext(scaffoldId);

  const systemPrompt = `${CODEBASE_IDENTITY_SHORT} You are writing the project specification that will be handed to the build engine. Output a clean markdown document with the following sections:

# Project Overview
(2-3 sentence description of what will be built)

# Key Features
(Bulleted list of specific features based on user answers)

# Design & Layout
(Layout approach, responsive behavior, visual style)

# Color Scheme
(Primary, secondary, accent colors — based on user preferences or sensible defaults)

# Backend Requirements
(Does this app need server-side persistence, authentication, or data storage? Decide based on the project's features.)
- If YES: list what is needed — e.g. "User authentication (signup/login)", "CRUD collections: todos, projects", "File uploads for avatars". Be specific about collections and auth flows.
- If NO: write exactly "None — frontend only."
- localStorage, sessionStorage, IndexedDB, and other browser-only persistence are frontend-only. They MUST use "None — frontend only." unless the user explicitly requested accounts, shared multi-user data, uploads, or server-side persistence.

# File Structure
(List only the smallest coherent set of user-facing files needed for the first usable version. For an ordinary single-screen React/Vite app, prefer src/App.tsx + src/index.css and at most 1-2 supporting modules. For an ordinary single-screen Next app, prefer app/page.tsx + app/globals.css and at most 1-2 supporting modules. Do not create a separate component, data file, or helper for each one-off section.)

# Technical Notes
(Implementation details: chosen tech stack, any notable patterns)

Rules:
${scaffoldBlock
    ? '- The starter template is already chosen (see below). Write the plan FOR it. The "Technical Notes" section must name it and must not propose a different stack.'
    : '- Choose the best technology for the project (vanilla HTML/CSS/JS for simple sites, React/Vue/Svelte + Vite for complex apps)'}
- Be specific and actionable — this plan will be given directly to a code generator
- Use the user's exact preferences from the Q&A
- Keep it concise but complete. The plan is a requirements guide, not an invitation to invent architecture.
- Build the entry page and its primary interaction first. Split files only for real reuse, a separate route, or when one file would become genuinely difficult to maintain.
- The platform provides a ready-made backend (TrailBase) with auth, database, and file storage — do NOT suggest setting up a custom server, database, or ORM. If the app needs persistence or auth, list the requirements in Backend Requirements and the build engine will provision it automatically`;

  const userPrompt = `The user wants to build: "${originalPrompt}"

Here are their answers to our clarifying questions:

${qaText}
${scaffoldBlock ? `\n${scaffoldBlock}\n` : ''}
Write the project plan.`;

  const start = Date.now();
  const { content, usage } = await glueChat(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { model: PLAN_MODEL, maxTokens: 4096, temperature: 0.7 }
  );
  const elapsed = Date.now() - start;
  log.info('Plan generated', { elapsed, model: PLAN_MODEL, tokens: usage.total_tokens || '?' });

  return content.trim();
}

/**
 * Revise an existing project plan based on user feedback via PLAN_MODEL (SMART tier by default).
 * Returns updated markdown string.
 */
export async function glueRevisePlan(currentPlan, userFeedback) {
  const systemPrompt = `${CODEBASE_IDENTITY_SHORT} You are revising the project specification based on user feedback. Apply their changes and return the COMPLETE revised plan in the same markdown format. Do not explain what changed — just output the revised plan.`;

  const userPrompt = `Current plan:

${currentPlan}

User's feedback:
"${userFeedback}"

Output the revised plan:`;

  const start = Date.now();
  const { content, usage } = await glueChat(
    [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    { model: PLAN_MODEL, maxTokens: 4096, temperature: 0.7 }
  );
  const elapsed = Date.now() - start;
  log.info('Plan revised', { elapsed, model: PLAN_MODEL, tokens: usage.total_tokens || '?' });

  return content.trim();
}

/**
 * Generate a project build summary from Q&A history via Llama 8B.
 * Returns { keyFeatures: string[], designApproach: string[], structure: string[] }
 */
export async function glueBuildSummary(qaHistory, originalPrompt, plan, scaffoldId) {
  const qaText = qaHistory
    .map((qa, i) => `Q${i + 1}: ${qa.questionText}\nA${i + 1}: ${qa.answer}`)
    .join('\n');

  // If we have the full plan, use it — it has better details than raw Q&A
  const planContext = plan ? `\nApproved plan:\n${plan.slice(0, 2000)}` : '';

  // The starter's REAL file list. Without this the summary invented a generic
  // index.html / styles.css / script.js tree and showed it to the user in the
  // approval UI, even when the plan itself correctly named a game scaffold with
  // an entirely different structure.
  const scaffoldFiles = await scaffoldEntryFiles(scaffoldId);
  const structureContext = scaffoldFiles.length
    ? `\n\nThe project starts from an EXISTING template with these files:\n${
      scaffoldFiles.map((f) => `- ${f}`).join('\n')
    }\nThe "structure" field MUST describe these files (plus any genuinely new ones). Do NOT invent a generic file tree.`
    : '';

  const start = Date.now();
  const { content } = await glueChat(
    [
      {
        role: 'system',
        content: `Extract a structured build summary as JSON. Respond with ONLY valid JSON, no markdown.
Format: {"keyFeatures": ["feature1", "feature2", ...], "designApproach": ["approach1", "approach2", ...], "structure": ["file1.html", "file2.css", ...]}

Rules:
- keyFeatures: 4-7 SPECIFIC, descriptive features (e.g. "Sticky navbar with blur backdrop effect", "Hero section with animated gradient", "Dark/light theme toggle"). NOT vague like "Home page" or "Navigation".
- designApproach: 3-4 specific approaches (e.g. "Dark theme with neon accents", "CSS Grid responsive layout", "Local editorial serif + refined sans stack", "React + Vite")
- structure: 3-8 specific filenames the project will contain
- Pull details from the plan if available — it has the most accurate info`,
      },
      {
        role: 'user',
        content: `Project: "${originalPrompt}"\n\n${qaText}${planContext}${structureContext}`,
      },
    ],
    // SMART tier — this JSON summary is shown to the user in the plan-
    // review UI BEFORE they approve the build. A wrong/weak summary
    // misleads the approval decision and locks us into a bad plan.
    { model: SMART_MODEL, maxTokens: 400, temperature: 0.5 }
  );
  const elapsed = Date.now() - start;
  log.info('Build summary', { elapsed });

  // Parse JSON, fallback to defaults
  try {
    const parsed = JSON.parse(content.trim());
    return {
      keyFeatures: Array.isArray(parsed.keyFeatures) ? parsed.keyFeatures : [],
      designApproach: Array.isArray(parsed.designApproach) ? parsed.designApproach : ['Modern web stack'],
      structure: Array.isArray(parsed.structure) ? parsed.structure : fallbackStructure(scaffoldFiles),
    };
  } catch {
    // Try extracting JSON from response
    const match = content.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        return {
          keyFeatures: Array.isArray(parsed.keyFeatures) ? parsed.keyFeatures : [],
          designApproach: Array.isArray(parsed.designApproach) ? parsed.designApproach : ['Modern web stack'],
          structure: Array.isArray(parsed.structure) ? parsed.structure : fallbackStructure(scaffoldFiles),
        };
      } catch {
        // fall through
      }
    }
    console.warn('[Glue] Failed to parse build summary, using defaults');
    return {
      keyFeatures: qaHistory.map((qa) => qa.answer).slice(0, 5),
      designApproach: ['Modern web stack', 'Responsive design'],
      structure: fallbackStructure(scaffoldFiles),
    };
  }
}

/**
 * Real entry files for a scaffold, so the approval UI shows the structure the
 * project will ACTUALLY have.
 * @param {string|null|undefined} scaffoldId
 * @returns {Promise<string[]>}
 */
async function scaffoldEntryFiles(scaffoldId) {
  if (!scaffoldId) return [];
  try {
    const { loadScaffoldManifest } = await import('../agent/scaffoldManifest.js');
    const manifest = await loadScaffoldManifest(scaffoldId);
    return (manifest?.entryFiles || []).filter((f) => !/^\.codebase|tsconfig/.test(f));
  } catch {
    return [];
  }
}

/**
 * Never fall back to a generic web page. If the starter is known, its own files
 * are the honest answer; if not, say so rather than inventing three filenames
 * that will not exist.
 * @param {string[]} scaffoldFiles
 */
function fallbackStructure(scaffoldFiles) {
  return scaffoldFiles.length ? scaffoldFiles.slice(0, 8) : ['(from the selected starter template)'];
}

// NOTE: glueIdentifyRelevantFiles and glueClassifyBuildType were removed —
// pre-flight now loads all project files (60KB budget) and buildType classification was unused.
