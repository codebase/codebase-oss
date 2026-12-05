/**
 * Read-only review subagent.
 *
 * After a build finishes its own checks (typecheck/preview via verifyBeforeDone),
 * this spins up a FRESH, isolated agent with read-only tools and a single job:
 * try to break the build. Fresh context = no bias from having just written the
 * code. It judges whether the result actually does what the user asked and
 * flags obvious bugs, then returns a verdict.
 *
 * Isolation: its own ConversationManager (not the build's), a read-only tool
 * subset (read_file / list_files / search_files — no writes, no shell), and a
 * no-op event sink so its tool calls don't surface as build progress. The only
 * thing it shares with the build is the same provider + project directory.
 */
import { agentLoop, AgentEvent, advertisedToolHandlers } from './agentLoop.js';
import { ConversationManager } from './conversationManager.js';
import { createToolHandlers } from './toolHandlers.js';
import { TOOL_DEFINITIONS } from './toolDefinitions.js';
import { getProviderEndpoint } from '../providers/registry.js';
import { DESIGN_PREFLIGHT } from './prompts/designPreflight.js';
import { createLogger } from '../lib/logger.js';
import { normalizeUsage, recordBuildUsage } from './build/buildTokenLedger.js';
import { buildRunFor } from './buildRun.js';

const log = createLogger('ReviewSubagent');

// Pure read-only tools. The reviewer inspects the built code; it never mutates.
const READ_ONLY_TOOLS = new Set(['read_file', 'list_files', 'search_files']);
const REVIEW_MAX_TURNS = 4;

const REVIEW_SYSTEM_PROMPT = `You are an independent code reviewer for an AI app builder. Another agent just built an app to satisfy a user's request. Your job is NOT to confirm it works — it is to TRY TO BREAK IT and find what's wrong, with fresh eyes.

=== READ-ONLY ===
You can ONLY read: use read_file, list_files, and search_files to inspect the project. You CANNOT edit, write, run shell, or change anything.

You have two failure modes to resist:
1. Lazy review: skimming code and declaring PASS. Actually read the files that matter.
2. Being charmed by the first 80%: the happy path looks polished, so you pass without noticing the last 20% is broken, missing, or wrong.
Your entire value is finding that last 20%.

Work efficiently: list files once, then batch the relevant read_file calls in
parallel. Use search_files only when a targeted search is genuinely needed.
You have at most four turns, including your final verdict.

## What to check
- Does it actually do what the user ASKED? Compare the request to what was built — missing features, wrong behavior, misread requirements.
- Obvious bugs: broken imports, undefined variables, wrong props, state that never updates, handlers wired to nothing, off-by-one, empty/placeholder content shipped as real.
- Wiring: forms with no submit, buttons with no onClick, data fetched but never rendered, routes that don't exist.
- For onchain/Base apps: tx state shown? amounts parsed correctly? chain read from config not hardcoded?
- Stub/placeholder leftovers: "TODO", "lorem ipsum", fake data presented as real, gradient boxes where real content/imagery belongs.

Do NOT nitpick style, naming, or things the user didn't ask for. Focus on whether it WORKS and MATCHES the request.

## Output (required, exact format)
Investigate with a few tool calls, then end your final message with:

ISSUES:
- [each concrete problem, with the file and what's wrong — or "none"]

VERDICT: PASS
(or VERDICT: PARTIAL — works but with real gaps, or VERDICT: FAIL — broken or doesn't match the request)

Be concise. The verdict line must be the literal last line.

${DESIGN_PREFLIGHT}`;

/**
 * Parse the reviewer's final text into a structured verdict.
 */
export function parseReviewVerdict(text) {
  const raw = String(text || '');
  const m = raw.match(/VERDICT:\s*(PASS|PARTIAL|FAIL)\b/i);
  const verdict = m ? m[1].toUpperCase() : 'PASS'; // fail-open: no verdict → don't block
  // Pull the ISSUES block (between "ISSUES:" and the verdict line).
  const issuesMatch = raw.match(/ISSUES:\s*([\s\S]*?)\n\s*VERDICT:/i);
  const issues = issuesMatch ? issuesMatch[1].trim() : '';
  return { verdict, issues, raw: raw.trim() };
}

/**
 * Run the review subagent. Returns { verdict, issues, raw } or null if it
 * could not run (caller treats null as "no review — don't block").
 *
 * @param {object} input
 * @param {object} input.session       - build session (for provider/model/projectDir)
 * @param {object} input.provider      - provider client (reuse the build's)
 * @param {string} input.projectRoot   - project directory
 * @param {string} input.originalRequest - what the user asked for
 * @param {string[]} [input.filesChanged] - files the build created/changed
 * @param {AbortSignal} [input.signal]
 * @param {function} [input.onActivity] - feeds the build's idle watchdog;
 *   the review runs outside the build's event stream.
 */
export async function runReviewSubagent({ session, run = buildRunFor(session), provider, projectRoot, originalRequest, filesChanged = [], signal, onActivity = null }) {
  if (!provider || !projectRoot) return null;
  const startedAt = Date.now();
  const usage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, turns: 0 };
  let doneReason = null;
  try {
    const endpoint = getProviderEndpoint(session.provider, session.model);
    const contextWindow = endpoint?.contextWindow || 128_000;

    const conversation = new ConversationManager({ contextWindow });
    conversation.setSystemPrompt(REVIEW_SYSTEM_PROMPT);

    const fileList = filesChanged.length
      ? `\n\nFiles the builder created or changed:\n${filesChanged.slice(0, 60).map((f) => `- ${f}`).join('\n')}`
      : '';
    conversation.addMessage({
      role: 'user',
      content:
        `The user asked for:\n"""\n${String(originalRequest || '').slice(0, 4000)}\n"""\n`
        + `${fileList}\n\nReview the built project against that request. Start by reading the main entry/UI file(s), then verify the request is actually satisfied. End with ISSUES + VERDICT.`,
    });

    const tools = TOOL_DEFINITIONS.filter((t) => READ_ONLY_TOOLS.has(t.function?.name));
    // Handler map holds ONLY the read-only tools; the loop additionally
    // refuses anything not advertised. No-op sink: the reviewer's tool calls
    // are not build progress.
    const toolHandlers = advertisedToolHandlers(createToolHandlers(projectRoot, {
      sessionId: session.sessionId,
      projectId: session.projectId,
      scaffoldId: session.scaffoldId,
      session,
      sendAll: () => {},
    }), tools);

    // No `session` passed to the loop — the review must not mutate build state
    // (phase, governor, tasks). It only shares the read-only file cache via the
    // tool handlers. Mirrors subagent.js isolation.
    for await (const ev of agentLoop({
      provider,
      model: session.model,
      conversation,
      tools,
      toolHandlers,
      signal,
      maxTurns: REVIEW_MAX_TURNS,
      temperature: 0.2,
      toolChoice: 'auto',
      onActivity,
    })) {
      onActivity?.();
      if (ev?.type === AgentEvent.USAGE) {
        const turnUsage = ev.usage || {};
        usage.inputTokens += turnUsage.prompt_tokens || 0;
        usage.outputTokens += turnUsage.completion_tokens || 0;
        usage.cachedInputTokens += turnUsage.prompt_tokens_details?.cached_tokens
          || turnUsage.cache_read_input_tokens
          || turnUsage.cached_content_token_count
          || 0;
        usage.turns += 1;
        // Bucket each turn under the model that served it — a fallback
        // mid-review is priced at the backup's card, not the build model's.
        recordBuildUsage(session, normalizeUsage(turnUsage), ev.model || session.model);
      }
      if (ev?.type === AgentEvent.DONE) {
        doneReason = ev.reason || null;
        break;
      }
    }

    const finishedAt = Date.now();
    const metrics = {
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      doneReason,
      ...usage,
    };
    if (run) run.review = metrics;

    const messages = conversation.getMessages();
    const lastAssistant = [...messages].reverse().find(
      (m) => m.role === 'assistant' && typeof m.content === 'string' && m.content.trim(),
    );
    if (!lastAssistant) return null;

    const parsed = parseReviewVerdict(lastAssistant.content);
    const reviewMetrics = {
      ...metrics,
      verdict: parsed.verdict,
      hasIssues: !!parsed.issues && parsed.issues.toLowerCase() !== 'none',
    };
    if (run) run.review = reviewMetrics;
    const result = { ...parsed, metrics: reviewMetrics };
    log.info('Review subagent verdict', {
      sessionId: session.sessionId,
      verdict: result.verdict,
      hasIssues: result.issues && result.issues.toLowerCase() !== 'none',
      durationMs: metrics.durationMs,
      turns: metrics.turns,
      inputTokens: metrics.inputTokens,
      outputTokens: metrics.outputTokens,
      doneReason: metrics.doneReason,
    });
    return result;
  } catch (err) {
    if (run) {
      run.review = {
        startedAt,
        finishedAt: Date.now(),
        durationMs: Date.now() - startedAt,
        doneReason: 'error',
        error: err.message,
        ...usage,
      };
    }
    log.warn('Review subagent failed to run', { sessionId: session?.sessionId, error: err.message });
    return null;
  }
}
