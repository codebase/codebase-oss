/**
 * Cross-model prompt template data for Group 4 of the
 * `feature-prompts-library-expansion.md` plan.
 *
 * Each entry below becomes one finalized Prompt via
 * `modelTargetedPrompts(...)` in `generate-prompts.ts`. The cross-product
 * of (model x use-case x variant) yields ~1,200 prompts per model.
 *
 * Census targets (Group 4):
 *   chatgpt | grok | openclaw | hermes | claude | gemini | llama  >= 500
 *
 * Scaffold default: every model-targeted prompt ships as `vanilla`. The
 * rendered page is a single-page "copy this prompt to your model" recipe;
 * no routing or framework boot is needed to render a code block + copy
 * button. (See "Scaffold Selection" in the feature plan.)
 *
 * Format-version tags (per task 4.3 of the plan) flow through to every
 * prompt's `tags` array so a future census or filter can pin a recipe to
 * the model release it was shaped for.
 */

import type { ScaffoldId } from "../lib/promptTagCatalog";

// ─── Types ───────────────────────────────────────────────────────

export type ModelId =
  | 'chatgpt'
  | 'grok'
  | 'openclaw'
  | 'hermes'
  | 'claude'
  | 'gemini'
  | 'llama';

export interface ModelSpec {
  id: ModelId;
  /** Human-readable name; used verbatim in titles. */
  label: string;
  /** Stamped on every emitted prompt so a recipe can be pinned to the
   *  model release it was shaped for. Format: `<model>-YYYY-MM`. */
  formatVersion: string;
  /** One-paragraph description of how the model expects messages —
   *  injected into the rendered recipe page so users know the shape. */
  formatBlurb: string;
  /** Native chat-format example showing system/user/assistant turn
   *  shape. Embedded verbatim in a fenced code block. */
  scaffoldExample: string;
  /** Native function/tool spec example. Embedded verbatim. */
  toolFormatExample: string;
}

export interface FormatVariant {
  /** kebab-case; also becomes the secondary tag on every emitted prompt. */
  id: string;
  /** Title-Case; appears in the prompt title parenthetical. */
  label: string;
  /** Two- to three-sentence guidance on what makes this variant distinct;
   *  injected into the rendered recipe page. */
  guidance: string;
}

export interface ModelPromptEntry {
  /** Unique title; goes verbatim into the generated Prompt title. */
  name: string;
  modelId: ModelId;
  useCase: string;
  variant: FormatVariant;
  scaffold: ScaffoldId;
  tags: string[];
}

// ─── Model specs ─────────────────────────────────────────────────

export const MODELS: ModelSpec[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    formatVersion: 'chatgpt-2025-12',
    formatBlurb:
      "OpenAI Chat Completions API: a `messages` array of role-tagged objects (`system`, `user`, `assistant`, `tool`). Tool / function calling rides on a top-level `tools` array; the assistant returns `tool_calls` with JSON-encoded arguments that your client must execute and feed back as a `tool` role message.",
    scaffoldExample:
`{
  "model": "gpt-5",
  "messages": [
    { "role": "system",    "content": "<SYSTEM>" },
    { "role": "user",      "content": "<USER>" },
    { "role": "assistant", "content": "<ASSISTANT>" }
  ]
}`,
    toolFormatExample:
`{
  "type": "function",
  "function": {
    "name": "<TOOL_NAME>",
    "description": "<DESC>",
    "parameters": {
      "type": "object",
      "properties": { "<arg>": { "type": "string", "description": "..." } },
      "required": ["<arg>"]
    }
  }
}`,
  },
  {
    id: 'grok',
    label: 'Grok',
    formatVersion: 'grok-2025-12',
    formatBlurb:
      "xAI Chat Completions: OpenAI-compatible `messages` array with `system` / `user` / `assistant` roles. Grok emphasizes web-search and realtime tools — tool definitions live in `tools[]` and the assistant frequently elects to call `web_search` before answering.",
    scaffoldExample:
`{
  "model": "grok-3",
  "messages": [
    { "role": "system", "content": "<SYSTEM>" },
    { "role": "user",   "content": "<USER>" }
  ],
  "tool_choice": "auto"
}`,
    toolFormatExample:
`{
  "type": "function",
  "function": {
    "name": "web_search",
    "description": "Live web search via xAI's realtime fetcher.",
    "parameters": {
      "type": "object",
      "properties": { "query": { "type": "string" }, "freshness": { "type": "string" } },
      "required": ["query"]
    }
  }
}`,
  },
  {
    id: 'openclaw',
    label: 'OpenClaw',
    formatVersion: 'openclaw-2025-12',
    formatBlurb:
      "OpenClaw uses XML-like role tags and a retrieval-first prompt shape: every prompt body opens with a `<retrieved>` block holding the docs the assistant should ground its answer in, followed by `<system>`, `<user>`, and `<assistant>` blocks. If `<retrieved>` is empty the assistant must say so rather than guessing.",
    scaffoldExample:
`<retrieved>
  <doc id="1" source="<URL>">...</doc>
</retrieved>
<system>
  <SYSTEM>
</system>
<user>
  <USER>
</user>
<assistant>
  <ASSISTANT>
</assistant>`,
    toolFormatExample:
`<tool name="<TOOL_NAME>">
  <description><DESC></description>
  <input>
    <field name="<arg>" type="string" required="true"><HELP></field>
  </input>
</tool>`,
  },
  {
    id: 'hermes',
    label: 'Hermes',
    formatVersion: 'hermes-2025-12',
    formatBlurb:
      "Nous Hermes uses the ChatML scaffold: every turn is wrapped in `<|im_start|>role` / `<|im_end|>` markers. Function calls are emitted by the assistant inside `<tool_call>...</tool_call>` blocks containing JSON; tool results come back in `<tool_response>` blocks before the next assistant turn.",
    scaffoldExample:
`<|im_start|>system
<SYSTEM><|im_end|>
<|im_start|>user
<USER><|im_end|>
<|im_start|>assistant
<ASSISTANT><|im_end|>`,
    toolFormatExample:
`<tool_call>
{ "name": "<TOOL_NAME>", "arguments": { "<arg>": "<value>" } }
</tool_call>
<tool_response>
{ "result": "<RESULT>" }
</tool_response>`,
  },
  {
    id: 'claude',
    label: 'Claude',
    formatVersion: 'claude-2026-05',
    formatBlurb:
      "Anthropic Messages API: `system` is a top-level field (not a message), and `messages[]` alternates `user` / `assistant` turns. Tool use rides on the `tools` array; the assistant returns `tool_use` content blocks; your client returns matching `tool_result` content blocks before the next assistant turn.",
    scaffoldExample:
`{
  "model": "claude-opus-4-7",
  "system": "<SYSTEM>",
  "messages": [
    { "role": "user",      "content": "<USER>" },
    { "role": "assistant", "content": "<ASSISTANT>" }
  ]
}`,
    toolFormatExample:
`{
  "name": "<TOOL_NAME>",
  "description": "<DESC>",
  "input_schema": {
    "type": "object",
    "properties": { "<arg>": { "type": "string", "description": "..." } },
    "required": ["<arg>"]
  }
}`,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    formatVersion: 'gemini-2025-12',
    formatBlurb:
      "Google Gemini: `contents[]` of role-tagged objects (`user` / `model`) where each turn carries `parts[]` of text, inline-data (images / audio), or function-call blocks. Tools are declared under `tools[].functionDeclarations`. System guidance lives in a top-level `systemInstruction`.",
    scaffoldExample:
`{
  "systemInstruction": { "parts": [{ "text": "<SYSTEM>" }] },
  "contents": [
    { "role": "user",  "parts": [{ "text": "<USER>" }] },
    { "role": "model", "parts": [{ "text": "<MODEL>" }] }
  ]
}`,
    toolFormatExample:
`{
  "functionDeclarations": [{
    "name": "<TOOL_NAME>",
    "description": "<DESC>",
    "parameters": {
      "type": "object",
      "properties": { "<arg>": { "type": "string" } },
      "required": ["<arg>"]
    }
  }]
}`,
  },
  {
    id: 'llama',
    label: 'Llama',
    formatVersion: 'llama-2025-12',
    formatBlurb:
      "Llama 3.x chat template: turns are wrapped in `<|start_header_id|>role<|end_header_id|>` blocks ending with `<|eot_id|>`, with the prompt opening on `<|begin_of_text|>`. Tool calls use the `<|python_tag|>{json}<|eom_id|>` marker; tool results come back as a `tool` role turn.",
    scaffoldExample:
`<|begin_of_text|><|start_header_id|>system<|end_header_id|>

<SYSTEM><|eot_id|><|start_header_id|>user<|end_header_id|>

<USER><|eot_id|><|start_header_id|>assistant<|end_header_id|>

<ASSISTANT><|eot_id|>`,
    toolFormatExample:
`<|python_tag|>{ "name": "<TOOL_NAME>", "parameters": { "<arg>": "<value>" } }<|eom_id|>`,
  },
];

// ─── Format variants ─────────────────────────────────────────────
//
// 12 variants × 100 use cases × 7 models = 8,400 unique titles
// (1,200 per model — clears the 500 floor, approaches the 1,500/model
// long-term target in the plan).

export const FORMAT_VARIANTS: FormatVariant[] = [
  {
    id: 'system-prompt',
    label: 'System Prompt',
    guidance:
      'A single rich system message that establishes role, output format, and constraints. The user-message slot is left as a clearly labelled `{{user_input}}` placeholder so the recipe is drop-in.',
  },
  {
    id: 'function-call',
    label: 'Function-Call Tool Spec',
    guidance:
      'A multi-part prompt: a system message, a user query placeholder, and a single tool/function definition the assistant should call before answering. The tool spec is rendered in the model\'s native shape so it can be pasted into the API request as-is.',
  },
  {
    id: 'tool-use-loop',
    label: 'Tool-Use Loop',
    guidance:
      'A four-turn skeleton — system, user, assistant tool-call, tool-result, assistant final answer — demonstrating the full tool-use loop. Useful as a template when the assistant must call a tool, observe the result, and continue.',
  },
  {
    id: 'chain-of-thought',
    label: 'Chain-of-Thought',
    guidance:
      'Encourages explicit step-by-step reasoning before the final answer. Reasoning is wrapped in a `<thinking>` block; the final user-visible answer is wrapped in `<answer>` so client UIs can hide the scratchpad if desired.',
  },
  {
    id: 'few-shot',
    label: 'Few-Shot Examples',
    guidance:
      'Includes two or three worked examples in the system prompt before the user question, so the assistant matches the expected output shape without any extra instructions.',
  },
  {
    id: 'json-output',
    label: 'Strict JSON Output',
    guidance:
      'Constrains the assistant to return strict JSON conforming to a provided JSON Schema. Includes the schema and one fully-worked example output. The system message forbids any prose outside the JSON.',
  },
  {
    id: 'streaming',
    label: 'Streaming Render',
    guidance:
      'Shaped for incremental token streaming — the assistant emits a brief progress line, then a `<final>` block. Client UIs render the progress line live and replace it with the `<final>` block once parsing succeeds.',
  },
  {
    id: 'roleplay-persona',
    label: 'Roleplay Persona',
    guidance:
      'Assistant takes a named persona with backstory, voice, and refusal boundaries. The system prompt is laid out as a character sheet (Name / Voice / Knows / Refuses).',
  },
  {
    id: 'multi-turn',
    label: 'Multi-Turn Conversation',
    guidance:
      'Designed for ongoing conversation: the system prompt establishes context, the user starts with a goal, and the assistant is told to ask up to two clarifying questions before tooling or producing a final answer.',
  },
  {
    id: 'safety-guardrails',
    label: 'Safety Guardrails',
    guidance:
      'System message contains explicit refusal rules and an escalation path for unsafe topics. Includes one example refusal so the model picks up the desired tone (calm, brief, redirects to help resources where appropriate).',
  },
  {
    id: 'retrieval-grounded',
    label: 'Retrieval-Grounded',
    guidance:
      'System prompt instructs the assistant to ground every claim in attached `<docs>` blocks; if no doc supports a claim, the assistant must say "I don\'t know" rather than guessing. Citations are emitted as `[doc_id]` markers.',
  },
  {
    id: 'structured-extraction',
    label: 'Structured Extraction',
    guidance:
      'Extracts named entities or key-value pairs from raw user text into a strict object shape declared in the system message. Missing fields are returned as `null`; ambiguity is flagged in a `confidence` field on each value.',
  },
];

// ─── Use cases ───────────────────────────────────────────────────
//
// 100 broad-spectrum tasks people actually point an LLM at. Mixed across
// developer tooling, content / marketing, customer support, education,
// research, and creative work so the cross-product produces a useful
// gallery rather than a developer-only one.

export const MODEL_USE_CASES: string[] = [
  // Developer tooling (1-30)
  'SQL Query Helper',
  'Code Refactor Assistant',
  'Code Review Reviewer',
  'Test Case Generator',
  'Bug Reproducer',
  'Code Migration Helper',
  'Type Annotation Adder',
  'Comment Generator',
  'Doc-String Writer',
  'Variable Renamer',
  'Pull Request Description Writer',
  'Commit Message Generator',
  'Git Diff Explainer',
  'Stack Trace Analyzer',
  'Log Anomaly Detector',
  'Error Message Improver',
  'API Endpoint Designer',
  'OpenAPI Spec Generator',
  'Database Schema Designer',
  'Migration Plan Reviewer',
  'Performance Profile Analyzer',
  'Security Audit Helper',
  'Threat Model Drafter',
  'Penetration Test Plan',
  'Incident Postmortem Writer',
  'Runbook Generator',
  'Release Notes Writer',
  'Changelog Curator',
  'Roadmap Planner',
  'Sprint Planning Assistant',

  // Ops / agents (31-50)
  'Standup Note Summarizer',
  'Meeting Transcript Summarizer',
  'Email Triage Agent',
  'Calendar Booking Agent',
  'Travel Planner Agent',
  'Restaurant Booking Agent',
  'Customer Support Agent',
  'Returns and Refunds Agent',
  'Lead Qualification Agent',
  'Sales Outreach Writer',
  'Cold Email Personalizer',
  'IT Helpdesk Agent',
  'Password Reset Agent',
  'Knowledge Base Search Agent',
  'Document Q and A Agent',
  'Onboarding FAQ Bot',
  'HR Policy Q and A Bot',
  'Contract Clause Reviewer',
  'Privacy Policy Drafter',
  'Terms of Service Drafter',

  // Marketing / content (51-75)
  'Marketing Copy Generator',
  'SEO Title Optimizer',
  'Meta Description Writer',
  'Blog Post Outline Writer',
  'Long-Form Article Writer',
  'Headline A B Variant Generator',
  'Tweet Thread Composer',
  'LinkedIn Post Composer',
  'Newsletter Subject Line Generator',
  'Press Release Drafter',
  'Pitch Deck Outline Writer',
  'Investor Update Writer',
  'Resume Reviewer',
  'Cover Letter Writer',
  'Interview Practice Coach',
  'Coding Interview Coach',
  'System Design Interview Coach',
  'Salary Negotiation Coach',
  'Performance Review Drafter',
  'Three Sixty Feedback Synthesizer',
  'Job Description Writer',
  'Translation Assistant',
  'Localization QA Reviewer',
  'Style Guide Enforcer',
  'Tone Rewriter',

  // Research / analysis (76-90)
  'Reading Level Simplifier',
  'Plain-Language Editor',
  'Citation Generator',
  'Bibliography Formatter',
  'Research Paper Summarizer',
  'Survey Question Designer',
  'Survey Response Coder',
  'Sentiment Analyzer',
  'Topic Modeler',
  'Named Entity Extractor',
  'Intent Classifier',
  'Spam Filter Trainer',
  'Toxicity Moderator',
  'Trading Journal Summarizer',
  'Expense Categorizer',

  // Creative / personal (91-100)
  'Recipe Generator',
  'Workout Plan Generator',
  'Meal Plan Builder',
  'Story Co-Writer',
  'Game Master Agent',
  'Worldbuilding Assistant',
  'Lyric Co-Writer',
  'Image Caption Writer',
  'Video Script Writer',
  'Podcast Outline Writer',
];

// ─── Cross-product entry list ────────────────────────────────────
//
// 7 models × 100 use cases × 12 variants = 8,400 unique titles.
// Tags per entry: model leaf (e.g. `claude`), format-version stamp
// (`claude-2026-05`), and variant id (`function-call`). The
// `scaffold-vanilla` mirror tag is added by `finalize()` in
// generate-prompts.ts.

export const MODEL_PROMPT_ENTRIES: ModelPromptEntry[] = MODELS.flatMap((model) =>
  MODEL_USE_CASES.flatMap((useCase) =>
    FORMAT_VARIANTS.map((variant) => ({
      name: `${model.label} ${useCase} (${variant.label})`,
      modelId: model.id,
      useCase,
      variant,
      scaffold: 'vanilla' as const,
      tags: [model.id, model.formatVersion, variant.id],
    })),
  ),
);

/** Map from model id to spec — used by `modelTargetedPrompts` in
 *  generate-prompts.ts to look up the spec for each entry without an
 *  O(n) scan per render. */
export const MODELS_BY_ID: Record<ModelId, ModelSpec> = Object.fromEntries(
  MODELS.map((m) => [m.id, m]),
) as Record<ModelId, ModelSpec>;
