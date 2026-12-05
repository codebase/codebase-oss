/**
 * Subagent System — Parallel exploration with isolated context
 *
 * Modeled after Claude Code's Task tool. The parent agent can spawn
 * focused child agents that research, explore, or analyze in their own
 * context window, then return a summary to the parent.
 *
 * Why this matters:
 *   Parent agent asks: "How does the authentication system work?"
 *   Without subagents: Parent reads 20 files → blows its own context
 *   With subagents: Spawns subagent → subagent reads 20 files in its own
 *   context → returns 3-paragraph summary → parent sees only the summary
 *
 * Architecture:
 *   - Each subagent gets a fresh ConversationManager (own context window)
 *   - Subagents have read-only tools (read_file, list_files, search_files, shell)
 *   - Subagents run their own mini agentLoop
 *   - Depth limit prevents recursive subagent spawning
 *   - Parent sees only the final text response
 *
 * IMPROVEMENT over Claude Code: Claude Code's subagents use separate API
 * calls with full tool access. We restrict subagents to read-only tools
 * by default — a subagent exploring code shouldn't be writing files.
 * The parent decides what to write based on the subagent's findings.
 */

import { createLogger } from '../lib/logger.js';
import { agentLoop, AgentEvent, advertisedToolHandlers } from './agentLoop.js';
import { createCommandGuardHook } from './scaffoldCommandGuard.js';
import { ConversationManager } from './conversationManager.js';
import { createToolHandlers } from './toolHandlers.js';
import { getContextWindow } from '../providers/registry.js';
import { normalizeUsage, recordBuildUsage } from './build/buildTokenLedger.js';

const log = createLogger('Subagent');

/**
 * Maximum subagent depth. Prevents A spawning B spawning C spawning D...
 * Claude Code uses a depth limit of ~3. We use 1 — subagents can't spawn
 * their own subagents. This keeps things simple and predictable.
 */
const MAX_DEPTH = 1;

/**
 * Maximum turns for a subagent. Subagents should be focused tasks,
 * not open-ended explorations. 15 turns is plenty for reading files
 * and assembling a summary.
 */
const SUBAGENT_MAX_TURNS = 15;

/**
 * Subagent system prompt. Focused on exploration and analysis,
 * not modification.
 */
const SUBAGENT_SYSTEM_PROMPT = `You are a research subagent for codebase, an AI app builder platform. Your ONLY job is to explore code using your tools and produce a summary of findings.

You MUST use your tools (list_files, read_file, search_files, shell) to gather information. Do NOT answer from memory — always use tools to look at the actual code.

After gathering information, write a clear summary with:
- Specific file paths you found
- What each relevant file/function does
- Code patterns or conventions you observed
- Any issues or notable findings

Keep your summary concise but include concrete details (file names, function names, line numbers).

You can only READ — never modify files.`;

/**
 * Tool definitions available to subagents.
 * Read-only subset — no write_file, edit_file.
 * Shell is included but the system prompt instructs read-only usage.
 */
const SUBAGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'shell',
      description: 'Execute a shell command. Use for read-only operations: ls, cat, grep, git log, git diff, find, wc, head, tail, etc. Do NOT modify files or install packages.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'Shell command to execute.' },
          workdir: { type: 'string', description: 'Working directory relative to project root.' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read file contents with line numbers.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to project root.' },
          offset: { type: 'number', description: 'Starting line (1-based).' },
          limit: { type: 'number', description: 'Max lines to read.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List directory contents or match a glob pattern.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path relative to project root.' },
          pattern: { type: 'string', description: 'Glob pattern (e.g. "**/*.js").' },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Search file contents with regex. Returns matching lines with paths and line numbers.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regex pattern to search for.' },
          path: { type: 'string', description: 'Directory to search in.' },
          include: { type: 'string', description: 'File glob filter (e.g. "*.ts").' },
        },
        required: ['pattern'],
      },
    },
  },
];

/**
 * Create a subagent handler bound to a provider and project.
 *
 * Returns an async function that can be registered as a tool handler
 * in the parent agent's toolHandlers map.
 *
 * @param {object} options
 * @param {object} options.provider - Provider client (shared with parent)
 * @param {string} options.model - Model ID
 * @param {string} options.projectPath - Project root
 * @param {number} [options.currentDepth=0] - Current nesting depth
 * @param {AbortSignal} [options.signal] - Parent's abort signal
 * @returns {function} Subagent tool handler
 */
export function createSubagentHandler({ provider, model, projectPath, currentDepth = 0, signal, scaffoldId, sessionId, projectId, session = null }) {
  return async function subagentHandler({ task, context }, parentSignal) {
    if (!task) {
      return 'Error: "task" parameter is required. Describe what you want the subagent to research.';
    }

    // Depth check
    if (currentDepth >= MAX_DEPTH) {
      return 'Error: Maximum subagent depth reached. Complete this research with your own tools instead.';
    }

    const effectiveSignal = parentSignal || signal;

    log.info('Spawning subagent', {
      depth: currentDepth + 1,
      taskLength: task.length,
      hasContext: !!context,
    });

    const started = Date.now();

    try {
      // Build subagent prompt
      const prompt = context
        ? `Context from parent agent:\n${context}\n\nYour task:\n${task}`
        : task;

      // Fresh context for the subagent
      const contextWindow = getContextWindow(model);
      const conversation = new ConversationManager({
        contextWindow,
        compactionThreshold: 0.8, // Subagents can be more aggressive
        keepRecentMessages: 4,
      });
      conversation.setSystemPrompt(SUBAGENT_SYSTEM_PROMPT);
      conversation.addMessage({ role: 'user', content: prompt });

      // Subagent gets read-only tool handlers — but `shell` is still
      // available and can issue destructive commands, so the protected-
      // path guard needs the same scaffold context as the parent agent.
      // Only the advertised research tools get handlers (the loop also
      // refuses unadvertised names), and shell goes through the same
      // scaffold command guard as the parent's beforeToolCall.
      const toolHandlers = advertisedToolHandlers(createToolHandlers(projectPath, {
        sessionId,
        projectId,
        scaffoldId,
      }), SUBAGENT_TOOLS);
      const commandGuard = createCommandGuardHook(session || { scaffoldId });

      // Collect the final response
      let streamedText = '';
      let doneMessage = null;
      let turns = 0;

      for await (const event of agentLoop({
        provider,
        model,
        conversation,
        tools: SUBAGENT_TOOLS,
        toolHandlers,
        beforeToolCall: commandGuard,
        signal: effectiveSignal,
        maxTurns: SUBAGENT_MAX_TURNS,
        temperature: 0.3, // Lower temperature for consistent research
      })) {
        switch (event.type) {
          case AgentEvent.DONE:
            doneMessage = event.finalMessage || null;
            turns = event.turns || turns;
            break;
          case AgentEvent.TEXT_DELTA:
            // Accumulate all visible text as it streams
            streamedText += event.content;
            break;
          case AgentEvent.USAGE: {
            // Subagent spend used to be 100% unbilled — up to 8 concurrent
            // subagents x 15 turns of invisible tokens (audit A5). Mirror
            // the parent pipeline's normalization exactly.
            if (event.usage) {
              recordBuildUsage(session, normalizeUsage(event.usage), event.model || model);
            }
            break;
          }
          case AgentEvent.ERROR:
            if (event.fatal) {
              log.error('Subagent fatal error', { error: event.error });
              return `Subagent error: ${event.error}`;
            }
            break;
        }
      }

      // Prefer the DONE event's finalMessage (it's the clean, post-thinking text).
      // Fall back to streamed text if DONE didn't carry the message.
      const finalText = doneMessage || streamedText;

      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      log.info('Subagent complete', {
        depth: currentDepth + 1,
        turns,
        elapsed: elapsed + 's',
        responseLength: finalText.length,
      });

      if (!finalText.trim()) {
        return 'Subagent returned empty response. The task may have been too vague — try a more specific research question.';
      }

      return finalText;

    } catch (err) {
      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      if (err.name === 'AbortError') {
        return `Subagent aborted after ${elapsed}s`;
      }
      log.error('Subagent execution error', { error: err.message, elapsed: elapsed + 's' });
      return `Subagent error after ${elapsed}s: ${err.message}`;
    }
  };
}

/**
 * Get the subagent tool definition for the parent agent's tool list.
 * @returns {object} Tool definition in Chat Completions format
 */
export function getSubagentToolDefinition() {
  return {
    type: 'function',
    function: {
      name: 'dispatch_agent',
      description: [
        'Spawn a focused research subagent to explore code or analyze the project.',
        'The subagent runs in its own context window — it can read many files without',
        'consuming your context. Use this for:',
        '- Exploring unfamiliar parts of the codebase ("How does auth work in this project?")',
        '- Searching across many files ("Find all API endpoints and list them")',
        '- Analyzing patterns ("What testing framework and conventions does this project use?")',
        '- Understanding dependencies ("What packages are used and what are they for?")',
        'The subagent returns a summary. It can only READ — it cannot modify files.',
        'You should act on the summary by making changes yourself.',
      ].join(' '),
      parameters: {
        type: 'object',
        properties: {
          task: {
            type: 'string',
            description: 'A clear, specific research question or exploration task for the subagent.',
          },
          context: {
            type: 'string',
            description: 'Optional context from the current conversation that helps the subagent understand what you need.',
          },
        },
        required: ['task'],
      },
    },
  };
}
