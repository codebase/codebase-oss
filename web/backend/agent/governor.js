/**
 * Agent governor — the upper-harness layer that watches the agent loop
 * for failure modes the model alone won't escape, and intervenes by
 * injecting synthetic user messages or stopping the loop entirely.
 *
 * Pattern lifted from Claude Code's `query/tokenBudget.ts`: small,
 * focused, pure decision functions. The agent loop owns the iteration
 * structure and asks the governor "what now?" at well-defined points.
 *
 * Why we need this:
 *   Mid-tier models (qwen3.6-27b, gpt-oss-120b) often emit a turn full
 *   of "Let me create that file…" text but never call the tool. The
 *   build deadline's idle rule (buildDeadline.js) only fires after five
 *   silent minutes — too late. The governor catches this within a
 *   single turn and nudges the model with a synthetic user message that
 *   says "your next response MUST be a tool call." Same pattern Claude
 *   Code uses for token budget continuation, just inverted: they nudge
 *   "keep working", we nudge "stop talking and act."
 *
 * Rules, in the order onTurnEnd applies them:
 *   - loop guards, which run even when the policy is disabled:
 *       stuck-repetition — the identical call re-issued across turns
 *       tool-error-spiral — the same call failing MAX_TOOL_ERROR_REPEATS
 *         times, or every call failing MAX_CONSECUTIVE_FAILED_TURNS turns running
 *   - game execution budget (nudge at 6 min, stop at 8) — game scaffolds only
 *   - scaffold-check completion: a green `codebase:check` receipt ends a
 *     direct first build
 *   - wrap-up (wrapUpPolicy.js): soft time / file / stall budgets, then a
 *     clean complete
 *   - repeat-file-touch cap and the game full-rewrite rule, on productive turns
 *   - finish-check answered: a text reply to the finish-check nudge completes
 *   - repeated-output stop: two no-tool turns opening identically
 *   - the stall rule: text-only, finish-check, no-progress and stopped-early
 *     are one rule with one counter. The stop cap reads the run of stalls
 *     since the last productive turn; the wrap-up policy reads the total.
 *
 * Actions:
 *   - 'passthrough'  — turn made progress, agent loop handles normally
 *   - 'continue'     — inject `nudge` as a user message, run another turn
 *   - 'complete'     — end cleanly through the normal completion path
 *   - 'stop'         — break out of the loop with a structured reason
 *
 * On by default (isGovernorEnabled). FEATURE_AGENT_GOVERNOR=0 turns it off
 * process-wide; session._governorEnabled=false turns it off per session.
 */

import { createLogger } from '../lib/logger.js';
import { isToolFailure, VERIFICATION_CMD_RE as SHARED_VERIFICATION_CMD_RE } from './toolOutcome.js';
import { isGameScaffold } from '../services/scaffoldResolver.js';
import { WRAP_UP_NUDGE } from './wrapUpPolicy.js';
import { buildTasksOf } from './buildRun.js';

const log = createLogger('Governor');

/** Minimum chars in a text-only response before we treat it as a stall. */
const MIN_TEXT_FOR_NUDGE = 120;

/** After this many stall nudges with no productive turn between them, stop. */
const MAX_STALL_NUDGES = 3;

/** A game that only orients gets this many "write the game" nudges before a stop. */
const MAX_GAME_FIRST_WRITE_NUDGES = 3;

/** First N chars of two consecutive turns matching = repeat detection. */
const REPEAT_OUTPUT_THRESHOLD = 200;

/** Consecutive non-progress turns (only read/list/search/task_create) = stuck exploring. */
const MAX_NON_PROGRESS_TURNS = 3;

/**
 * Same file written/edited this many times in one build = looping. Stop.
 *
 * The count decays for every file a productive turn did NOT touch, so only
 * a sustained run of edits to one path with nothing else happening climbs
 * toward the cap. 16 sits well past the "polish" tail (write → fix lint →
 * tweak styles → tweak again) and only catches actual thrashing.
 */
const MAX_FILE_TOUCHES = 16;

/**
 * Games concentrate legitimately in one file (src/game.js) and tune it
 * across many small edits — the classic single-file-many-iterations shape
 * that the 16-touch cap misreads as thrashing. Higher backstop, same idea.
 */
const MAX_FILE_TOUCHES_GAME = 40;

/**
 * A game can need many targeted edits, but repeatedly replacing its entire
 * main file is a distinct failure mode: the model discards working code and
 * starts another polish pass until the build timeout wins. Intervene early,
 * then allow one chance to comply before stopping the loop.
 */
const GAME_FULL_WRITE_NUDGE_AT = 3;
const MAX_GAME_FULL_WRITES = 4;

/** Reserve the final two minutes of a game build for validation and browser QA. */
const GAME_FINISH_NUDGE_MS = 6 * 60_000;
const GAME_EXECUTION_STOP_MS = 8 * 60_000;

/** Same tool+args producing the same error this many times = stuck. Stop. */
const MAX_TOOL_ERROR_REPEATS = 3;

/** Turns in a row where every tool call failed, whatever the calls were. Stop. */
const MAX_CONSECUTIVE_FAILED_TURNS = 5;

/**
 * Max times the same mutating tool+target may be invoked across one build
 * before the model is stuck. Catches the "fixing the same file forever"
 * pathology where plausible-looking tool calls keep every clock alive but
 * never converge. The signature is content-aware for file tools — several
 * DIFFERENT edits to one file are iteration, only the IDENTICAL write/edit
 * repeats — and read-only tools are exempt (re-reading is legitimate).
 */
const TOOL_REPETITION_LIMIT = 6;

/**
 * Shell commands are deterministic: re-running `node probe.js` with the same
 * files converges by editing between runs, not by re-running, so the cap is
 * tighter. Verification commands (tsc, eslint, codebase:check) are the
 * exception — the model edits, re-checks, edits, re-checks by design.
 */
const SHELL_REPETITION_LIMIT = 3;
const VERIFICATION_REPETITION_LIMIT = 15;
const REPETITION_EXEMPT_TOOLS = new Set(['read_file', 'list_files', 'search_files']);
const CONTENT_AWARE_REPETITION_TOOLS = new Set(['write_file', 'edit_file', 'multi_edit']);

/**
 * Tools that actually move the build forward — they create files,
 * modify code, or close out work the user can see in the panel.
 * Anything outside this set counts as exploring/planning, which the
 * governor tolerates briefly but eventually nudges if it persists.
 */
const PROGRESS_TOOLS = new Set([
  'write_file',
  'edit_file',
  'multi_edit',
  'task_update',  // Real task transitions (status moves) count as progress.
  'generate_image',
  // Backend tools that mutate persistent state count as progress —
  // creating/seeding a table is just as load-bearing as writing a file.
  'backend_create_table',
  'backend_seed',
]);

/**
 * Tools that DO real setup work the build can't skip: dependency
 * installs, backend provisioning, project scaffolding. They aren't
 * "progress" in the file-output sense, but treating them as
 * exploration was punishing the model for doing prereqs correctly.
 *
 * Used only BEFORE the first write_file/edit_file/multi_edit. Once
 * the model has demonstrated it can write files, this exemption
 * lifts and `shell`/etc. count against the no-progress threshold as
 * before — at that point a return to pure shell-looping IS a stall.
 */
const SETUP_TOOLS = new Set([
  'shell',
  'backend_provision',
  'task_create',
  'read_file',
  'list_files',
]);

/** Tool calls that prove the model has started actual file output. */
const WRITE_TOOLS = new Set([
  'write_file',
  'edit_file',
  'multi_edit',
]);

/**
 * Shell commands that VERIFY/compile written code — building, typechecking,
 * linting, running the scaffold check or tests. Running these after writing is
 * real forward work (the model is checking its output, often before a fix), not
 * a no-progress stall. Without this, `shell`-to-compile turns after the first
 * write were counted as exploration and the model got nudged to "write files"
 * while it was legitimately compiling. Pure exploration (cat/ls/grep) still
 * counts against the threshold — only build/verify/test commands are exempt.
 */
export const VERIFICATION_CMD_RE = SHARED_VERIFICATION_CMD_RE;

export function isVerificationShell(call) {
  const name = call?.function?.name ?? call?.name;
  if (name !== 'shell') return false;
  try {
    const raw = call?.function?.arguments ?? call?.args ?? {};
    const args = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const cmd = args?.command ?? args?.cmd ?? '';
    return typeof cmd === 'string' && VERIFICATION_CMD_RE.test(cmd);
  } catch {
    return false;
  }
}

/**
 * Synthetic user message injected when a turn was text-only.
 *
 * Crafted to be short and imperative. Long nudges blend in with the
 * model's own thinking; short ones land. Lifted-from-Claude-Code
 * style: no apology, no "please", just a directive plus an out
 * (report a concrete blocker if you really can't proceed).
 */
const TEXT_ONLY_NUDGE =
  `Your previous response described what you would do but did not call any tools. ` +
  `The build only progresses when you call write_file, edit_file, or multi_edit. ` +
  `Your next response MUST include at least one tool call. ` +
  `Do not summarize, plan, or explain — act. ` +
  `If you genuinely cannot proceed, state the exact blocker once and stop.`;

/**
 * Text-only turn in a taskless direct first build after files exist. That
 * text is usually the model's closing summary, not a stall: the generic
 * "MUST call write_file" nudge made it rewrite finished files until the hard
 * timeout (GUI audit 2026-09-30, nine nudges). Route the finish through the
 * structured scaffold check, whose green receipt ends the build.
 */
const FINISH_CHECK_NUDGE =
  `If the requested app is complete, run \`npm run codebase:check\` once now — a passing check ends the build. ` +
  `If something is still missing, make the next file edit with write_file, edit_file, or multi_edit. ` +
  `Do not reply with a summary or plan; your next response must be one of those tool calls.`;

/**
 * Nudge for "stuck exploring" — model kept calling read/list/search
 * but never wrote anything. Common failure mode after a long chain
 * of read_file calls.
 */
const NO_PROGRESS_NUDGE =
  `You've made several tool calls in a row without writing or editing any files. ` +
  `Reading and listing don't move the build forward. ` +
  `Your next response MUST include a write_file, edit_file, or multi_edit call. ` +
  `Stop exploring and start producing.`;

function gameFullWriteNudge(path) {
  return (
    `You have fully replaced \`${path}\` several times. Stop rewriting it. ` +
    `Preserve the playable core that already exists. Use edit_file or multi_edit only for one targeted correctness fix, ` +
    `run one verification command, complete the remaining tasks, and finish. Do not add more features or polish.`
  );
}

const GAME_EXECUTION_BUDGET_NUDGE =
  `The game already has a playable preview and model execution is nearing its budget. ` +
  `Stop adding features and stop exploring. Make at most one targeted correctness edit, ` +
  `mark the remaining tasks complete, and finish now so validation and browser QA can run.`;

const GAME_FIRST_WRITE_NUDGE =
  `You have finished the one allowed orientation pass for this bounded game build. ` +
  `Your next response MUST rewrite src/game.js with the requested playable game. ` +
  `Do not read more files, search, plan, create tasks, or explain. Emit the file edit now.`;

/**
 * Nudge for "stopped too early" — model went text-only with pending
 * tasks remaining. Mirrors Claude Code's tokenBudget continuation
 * nudge: model was doing fine, just gave up before the work was done.
 */
const STOPPED_EARLY_NUDGE =
  `You stopped without finishing — there are still tasks marked pending or in-progress on the panel. ` +
  `Pick up the next task and continue. Do not summarize what's left, just keep working through it. ` +
  `Use task_update to mark a task in_progress, complete the work with the file tools, ` +
  `then task_update to completed. Repeat until the panel is clear.`;

/**
 * Read-time check: should this session use the governor?
 * Process-wide env wins; per-session flag overrides only as opt-in.
 */
export function isGovernorEnabled(session) {
  // Default ON. The tool-error spiral breaker (MAX_TOOL_ERROR_REPEATS) and
  // file-touch caps are the only thing that stops a model looping on a
  // failing tool from burning the full 20-minute build deadline — a real,
  // observed production failure mode. Explicit off-switch for debugging:
  // FEATURE_AGENT_GOVERNOR=0. Per-session opt-out still honored.
  if (process.env.FEATURE_AGENT_GOVERNOR === '0') return false;
  if (process.env.FEATURE_AGENT_GOVERNOR === '1') return true;
  return session?._governorEnabled !== false;
}

/**
 * Look at the session's task list and decide whether the build is
 * "winding down" — all tasks are completed (or there are none at
 * all). When that's true, a text-only turn is almost always the
 * model wrapping up rather than stalling, so we should NOT nudge.
 *
 * Cheap call — agentLoop hands us the session each turn.
 */
function isWindingDown(session) {
  const tasks = buildTasksOf(session);
  if (tasks.length === 0) return false;
  return tasks.every((t) => t.status === 'completed' || t.status === 'deleted');
}

/**
 * Inverse of isWindingDown: are there real outstanding tasks the model
 * should still be working on? Returns false if there are no tasks at
 * all (we don't fabricate work — fresh builds with no plan can finish
 * as soon as the model writes whatever it wrote).
 */
function hasPendingWork(session) {
  const tasks = buildTasksOf(session);
  if (tasks.length === 0) return false;
  return tasks.some((t) => t.status === 'pending' || t.status === 'in_progress');
}

function countPendingTasks(session) {
  return buildTasksOf(session).filter((t) => t.status === 'pending' || t.status === 'in_progress').length;
}

/** Marker the backend tools return once the app backend is latched unavailable. */
const BACKEND_UNAVAILABLE_PREFIX = 'BACKEND UNAVAILABLE:';

function isBackendUnavailableResult(result) {
  const out = result?.output;
  return typeof out === 'string' && out.trimStart().startsWith(BACKEND_UNAVAILABLE_PREFIX);
}

/**
 * Was this tool result an error? Delegates to the shared classifier in
 * toolOutcome.js so the governor and the agent loop can never disagree
 * again about what failure means (audit A3): Error/REFUSED prefixes,
 * shell timeouts, and non-zero exit-code trailers all count.
 */
function isToolError(result) {
  const out = result?.output;
  return typeof out === 'string' && isToolFailure(out);
}

/**
 * Did this turn run the scaffold's explicit contract check successfully?
 *
 * The scaffold checker prints one machine-readable JSON line. Requiring that
 * marker avoids trusting a shell exit code hidden by pipes such as `tail`, and
 * avoids treating arbitrary tests or typechecks as proof that the requested
 * app is ready for the platform's independent build/browser QA.
 */
export function hasSuccessfulScaffoldCheck(toolCalls, toolResults) {
  const calls = Array.isArray(toolCalls) ? toolCalls : [];
  const results = Array.isArray(toolResults) ? toolResults : [];
  const resultsById = new Map(results.map((result) => [result?.tool_call_id, result]));

  for (const call of calls) {
    const name = call?.function?.name ?? call?.name;
    if (name !== 'shell') continue;

    let args;
    try {
      const raw = call?.function?.arguments ?? call?.arguments ?? '{}';
      args = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      continue;
    }
    const command = args?.command ?? args?.cmd ?? '';
    if (typeof command !== 'string' || !/\bcodebase:check\b/.test(command)) continue;

    const result = resultsById.get(call?.id);
    if (!result || isToolError(result) || typeof result.output !== 'string') continue;
    const marker = result.output.match(/(?:^|\n)CODEBASE_CHECK_RESULT=(\{[^\n]*\})(?:\n|$)/);
    if (!marker) continue;
    try {
      const receipt = JSON.parse(marker[1]);
      if (receipt?.ok === true && receipt?.counts?.errors === 0) return true;
    } catch {
      // A malformed marker is not completion evidence.
    }
  }
  return false;
}

/**
 * Compact, stable signature for "this exact tool call". Used to count
 * repeated failures of the same call+args combo. We hash the args
 * cheaply rather than keep them verbatim — the signature is for
 * comparison, not display, so a SHA-style fingerprint is enough.
 *
 * The hash is intentionally weak (FNV-1a-ish) — collision risk is
 * acceptable here because a false-positive would just slow down a
 * stop by one turn, and the consequence is only "we stopped a build."
 */
/** Cheap, stable string fingerprint (djb2) — for repetition signatures only. */
function fingerprint(str) {
  let h = 5381;
  const s = String(str);
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

/**
 * Identity of a tool call for the repetition guard: tool name plus its key
 * target (path or command), plus a fingerprint of the change for file tools.
 * Null for read-only tools and calls without a target.
 */
function repetitionSignature(call) {
  const name = call?.function?.name ?? call?.name;
  if (!name || REPETITION_EXEMPT_TOOLS.has(name)) return null;
  let args;
  try {
    const raw = call?.function?.arguments ?? call?.arguments ?? '{}';
    args = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    args = {};
  }
  const target = args?.path || args?.file || args?.command || args?.cmd || '';
  if (!target) return null;
  let sig = `${name}:${String(target).slice(0, 200)}`;
  if (CONTENT_AWARE_REPETITION_TOOLS.has(name)) {
    const change = name === 'write_file'
      ? (args.content || '')
      : JSON.stringify(args.edits || `${args.old_text || ''}»${args.new_text || ''}`);
    sig += `:${fingerprint(change)}`;
  }
  return sig;
}

function repetitionLimit(signature) {
  if (!signature.startsWith('shell:')) return TOOL_REPETITION_LIMIT;
  return VERIFICATION_CMD_RE.test(signature) ? VERIFICATION_REPETITION_LIMIT : SHELL_REPETITION_LIMIT;
}

function toolCallSignature(call) {
  const name = call?.function?.name ?? call?.name ?? 'unknown';
  let argsStr = '';
  try {
    const raw = call?.function?.arguments ?? call?.arguments ?? '';
    argsStr = typeof raw === 'string' ? raw : JSON.stringify(raw);
  } catch {
    argsStr = '';
  }
  // Truncate before hashing — huge file write contents would dominate
  // the cost. The first 256 chars include the path/file/operation
  // shape that's relevant for "is this the same call?" identity.
  const trimmed = argsStr.slice(0, 256);
  let h = 0x811c9dc5;
  for (let i = 0; i < trimmed.length; i++) {
    h = (h ^ trimmed.charCodeAt(i)) * 0x01000193;
    h = h >>> 0;
  }
  return `${name}:${h.toString(16)}`;
}

/**
 * Pull the set of file paths a turn's tool calls touched. Only counts
 * tools that produce visible file changes — `read_file` deliberately
 * does not, even though it has a path argument, because reads aren't
 * a loop signal.
 *
 * Tool args arrive as JSON strings (OpenAI shape). Bad JSON yields
 * an empty result rather than an exception — a malformed call isn't
 * a governor concern.
 */
function collectTouchedPaths(calls) {
  const paths = new Set();
  for (const c of calls) {
    const name = c?.function?.name ?? c?.name;
    if (name !== 'write_file' && name !== 'edit_file' && name !== 'multi_edit') continue;
    let args;
    try {
      const raw = c?.function?.arguments ?? c?.arguments ?? '{}';
      args = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      continue;
    }
    if (typeof args?.path === 'string' && args.path) {
      paths.add(args.path);
    } else if (Array.isArray(args?.edits)) {
      for (const e of args.edits) {
        if (typeof e?.path === 'string' && e.path) paths.add(e.path);
      }
    }
  }
  return paths;
}

function collectFullWritePaths(calls) {
  const paths = new Set();
  for (const c of calls) {
    const name = c?.function?.name ?? c?.name;
    if (name !== 'write_file') continue;
    try {
      const raw = c?.function?.arguments ?? c?.arguments ?? '{}';
      const args = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (typeof args?.path === 'string' && args.path) paths.add(args.path);
    } catch {
      // Malformed tool arguments are handled by the executor.
    }
  }
  return paths;
}

/**
 * Create a per-build governor instance. State is held inside the
 * closure; the agent loop just calls onTurnEnd() and acts on the
 * decision.
 *
 * @param {object} opts
 * @param {boolean} [opts.enabled] - Policy switch. Disabled = loop guards only:
 *   no nudges, completion, caps or budgets. agentLoop uses that mode when a
 *   caller (subagent, review, repair) supplies no governor of its own.
 * @param {string}  [opts.sessionId] - For logging only.
 * @param {object}  [opts.session]   - Session ref for winding-down checks.
 * @param {Function} [opts.now]      - Clock injection for deterministic tests.
 */
export function createGovernor({
  enabled = true,
  sessionId = '?',
  session = null,
  now = Date.now,
  allowPostWriteCompletion = false,
  completeOnSuccessfulScaffoldCheck = false,
  carryStartedAt = null,
  wrapUp = null,
} = {}) {
  // A replacement governor (zero-tool recovery) must not restart the game
  // execution clock — that doubled the "8-minute" budget (audit A6). Spiral
  // counters intentionally start fresh: the retry is a new strategy.
  const startedAt = carryStartedAt ?? now();
  /**
   * The stall counter: every stall nudge (text-only, finish-check,
   * no-progress, stopped-early) increments it and nothing resets it. The
   * wrap-up policy reads the total; the stop cap reads the run since the
   * last productive turn (`stallNudges - stallNudgesAtLastProgress`).
   */
  let stallNudges = 0;
  let stallNudgesAtLastProgress = 0;
  /** The most recent stall, until a productive or forgiving turn clears it. */
  let lastStall = null;
  /** Opening prefix of the most recent assistant turn (for repeat detection). */
  let lastTurnSignature = null;
  /** "Write the game" nudges issued to a game that only orients. */
  let gameFirstWriteNudges = 0;
  /**
   * Consecutive turns with tool calls but no progress-making tools.
   * Resets on any productive (write/edit/task-transition) turn.
   */
  let nonProgressTurns = 0;
  /**
   * Per-file touch counter — incremented every time write_file,
   * edit_file, or multi_edit names this path. After MAX_FILE_TOUCHES
   * the build is genuinely looping and we stop.
   */
  const fileTouchCount = new Map();
  /** Per-path count of whole-file replacements in game scaffolds. */
  const gameFullWriteCount = new Map();
  /** Paths that already received the finish-now rewrite nudge. */
  const gameRewriteNudgedPaths = new Set();
  /** Whether the game execution-budget warning has already been injected. */
  let gameExecutionBudgetNudged = false;
  /**
   * Per-call-signature failure counter — keyed on tool name + a hash
   * of the arguments. After MAX_TOOL_ERROR_REPEATS hits of the same
   * signature, the model is stuck retrying the same broken call and
   * we stop instead of letting it grind through max-turns.
   */
  const toolFailureCount = new Map();
  /** Failure signatures of verification commands; a successful edit clears their counts. */
  const verificationFailureSigs = new Set();
  /** Repetition signature → times seen (once per turn), for the stuck-repetition guard. */
  const repetitionCount = new Map();
  /** Tool turns in a row where every call failed. */
  let consecutiveFailedTurns = 0;
  /**
   * Telemetry: every nudge reason recorded for the build's final
   * summary. Lets us see "this build had 2 text-only nudges and 1
   * no-progress nudge" without grepping logs.
   */
  const nudgeReasons = [];
  /** First turn (1-indexed) the governor intervened on, for latency stats. */
  let firstInterventionTurn = null;
  /**
   * Has the model written ANY file yet (write_file / edit_file /
   * multi_edit)? Used to gate the no-progress nudge: before the first
   * write, treat setup tools (shell / backend_provision / task_create
   * / read_file) as legitimate prereq work and skip the nudge. After
   * the first write, the strict rules apply — at that point a return
   * to pure exploration is a real stall.
   */
  let firstWriteSeen = false;
  /** Pre-write game turns are intentionally bounded to one orientation batch. */
  let preWriteGameTurns = 0;
  /** Distinct paths written this build — the wrap-up file budget. */
  const writtenPaths = new Set();
  /**
   * Loop telemetry (model-loop speed, 2026-10-01). The model loop is the
   * user's wait on a first build; these answer "where did the time go" from
   * one Governor-summary line: how long until the first write, how many
   * turns and tool calls, whether writes were batched, how much the model
   * thought (chars, as streamed) and how much of that came before any write.
   */
  const loop = {
    turns: 0,
    toolCalls: 0,
    writeCalls: 0,
    writeTurns: 0,
    timeToFirstWriteMs: null,
    firstWriteTurn: null,
    thinkingChars: 0,
    thinkingCharsBeforeFirstWrite: 0,
    /** Calls per tool name: what the turns that wrote nothing were doing. */
    toolCallsByName: {},
    /** Queue messages injected between turns, and the live-preview errors among them. */
    steeringInjections: 0,
    previewSteeringInjections: 0,
  };
  /** Wrap-up state (see wrapUpPolicy.js); null trigger = not nudged yet. */
  let wrapUpTrigger = null;
  let wrapUpNudgedAt = null;
  let wrapUpFinished = false;

  function stallStreak() {
    return stallNudges - stallNudgesAtLastProgress;
  }

  /** Counted for every turn, before any rule runs, so a disabled governor still reports. */
  function recordLoopTelemetry({ turn, calls, thinkingChars }) {
    loop.turns += 1;
    loop.toolCalls += calls.length;
    const chars = Number.isFinite(thinkingChars) && thinkingChars > 0 ? thinkingChars : 0;
    loop.thinkingChars += chars;
    for (const c of calls) {
      const name = c?.function?.name ?? c?.name ?? 'unknown';
      loop.toolCallsByName[name] = (loop.toolCallsByName[name] ?? 0) + 1;
    }
    const writes = calls.filter((c) => WRITE_TOOLS.has(c?.function?.name ?? c?.name)).length;
    if (loop.timeToFirstWriteMs == null) loop.thinkingCharsBeforeFirstWrite += chars;
    if (writes === 0) return;
    loop.writeCalls += writes;
    loop.writeTurns += 1;
    if (loop.timeToFirstWriteMs == null) {
      loop.timeToFirstWriteMs = now() - startedAt;
      loop.firstWriteTurn = turn;
    }
  }

  /** Steering the agent loop drained before a turn; `sources` is one entry per message. */
  function recordSteeringTelemetry({ sources }) {
    const list = Array.isArray(sources) ? sources : [];
    loop.steeringInjections += list.length;
    loop.previewSteeringInjections += list.filter((source) => source === 'preview-runtime').length;
  }

  /** A nudge of any rule; `nudgeCount` is its ordinal among this build's nudges. */
  function nudge({ turn, reason, nudge: text, rule = reason }) {
    nudgeReasons.push(reason);
    if (firstInterventionTurn == null) firstInterventionTurn = turn;
    return { action: 'continue', rule, reason, nudge: text, nudgeCount: nudgeReasons.length };
  }

  /**
   * The stall rule. `kind` names what stalled (telemetry and the nudge text);
   * `forgivable` marks a no-tool stall, which a tool-calling answer forgives.
   */
  function stall({ turn, kind, nudge: text, forgivable }) {
    if (stallStreak() >= MAX_STALL_NUDGES) {
      log.warn('Governor stop: model keeps stalling', {
        sessionId, turn, kind, stallNudges, streak: stallStreak(),
      });
      if (firstInterventionTurn == null) firstInterventionTurn = turn;
      return {
        action: 'stop',
        reason: 'too-many-nudges',
        nudgeCount: nudgeReasons.length,
        detail: { rule: 'stall', kind, stallNudges },
      };
    }
    stallNudges += 1;
    lastStall = { kind, forgivable };
    log.info('Governor nudge: stall', { sessionId, turn, kind, stallNudges, streak: stallStreak() });
    return nudge({ turn, reason: kind, nudge: text, rule: 'stall' });
  }

  function stop({ turn, reason, detail }) {
    if (firstInterventionTurn == null) firstInterventionTurn = turn;
    return { action: 'stop', reason, nudgeCount: nudgeReasons.length, detail };
  }

  /**
   * Loop guards: the mechanical "this exact thing again" detectors. They run
   * before, and regardless of, the policy rules — a subagent, a repair pass
   * or a FEATURE_AGENT_GOVERNOR=0 build still must not grind one call until
   * the build deadline. Order matters and is pinned by tests: an identical
   * call loop is repetition even when it also fails; a varied-but-failing
   * loop is a spiral.
   */
  function loopGuards({ turn, calls, results }) {
    if (calls.length === 0) return null;

    // 1. Identical call re-issued across turns (counted once per turn).
    const seenThisTurn = new Set();
    for (const call of calls) {
      const signature = repetitionSignature(call);
      if (!signature || seenThisTurn.has(signature)) continue;
      seenThisTurn.add(signature);
      const count = (repetitionCount.get(signature) || 0) + 1;
      repetitionCount.set(signature, count);
      const limit = repetitionLimit(signature);
      if (count >= limit) {
        log.error('Governor stop: tool repetition limit reached', {
          sessionId, turn, signature, count, limit,
        });
        return stop({ turn, reason: 'stuck-repetition', detail: { signature, count, limit } });
      }
    }

    if (results.length === 0) return null;

    // A verification command (codebase:check, tsc, a build) re-run after a
    // successful edit checks new code: its earlier failures were answered,
    // not retried. Edit → check → edit → check is iteration, not a spiral;
    // the repetition guard still caps the check itself.
    const wroteThisTurn = results.some((result) => {
      if (isToolError(result)) return false;
      const call = calls.find((c) => c?.id === result?.tool_call_id);
      return WRITE_TOOLS.has(call?.function?.name ?? call?.name);
    });
    if (wroteThisTurn) {
      for (const sig of verificationFailureSigs) toolFailureCount.delete(sig);
      verificationFailureSigs.clear();
    }

    // 2. The same call+args failing N times: the model can't recover from
    //    this error and nudges won't help.
    let everyCallFailed = true;
    for (const result of results) {
      if (!isToolError(result)) {
        everyCallFailed = false;
        continue;
      }
      const call = calls.find((c) => c?.id === result?.tool_call_id);
      if (!call) continue;
      const callSig = toolCallSignature(call);
      if (isVerificationShell(call)) verificationFailureSigs.add(callSig);
      const count = (toolFailureCount.get(callSig) || 0) + 1;
      toolFailureCount.set(callSig, count);
      if (count >= MAX_TOOL_ERROR_REPEATS) {
        log.warn('Governor stop: tool-error spiral', { sessionId, turn, signature: callSig, count });
        return stop({
          turn,
          reason: 'tool-error-spiral',
          detail: { kind: 'same-call', toolName: call?.function?.name ?? call?.name ?? 'unknown', count },
        });
      }
    }

    // 3. Every call failed, N turns running — varied calls, same outcome.
    if (!everyCallFailed) {
      consecutiveFailedTurns = 0;
      return null;
    }
    consecutiveFailedTurns += 1;
    log.warn('Governor: every tool call failed this turn', { sessionId, turn, consecutiveFailedTurns });
    if (consecutiveFailedTurns >= MAX_CONSECUTIVE_FAILED_TURNS) {
      log.error('Governor stop: consecutive failed turns', { sessionId, turn, count: consecutiveFailedTurns });
      return stop({
        turn,
        reason: 'tool-error-spiral',
        detail: { kind: 'every-call', count: consecutiveFailedTurns },
      });
    }
    return null;
  }

  function wrapUpTriggerNow(elapsedMs) {
    if (elapsedMs >= wrapUp.softMs) return 'time';
    if (writtenPaths.size >= wrapUp.fileBudget) return 'files';
    if (stallNudges >= wrapUp.nudgeBudget) return 'nudges';
    return null;
  }

  /**
   * Soft wrap-up: once a limit is crossed, nudge once to finish; if the model
   * keeps working past the grace window (or answers with a closing text turn),
   * complete through the normal path instead of waiting for the hard timeout.
   * Returns a decision, or null to fall through to the other rules.
   */
  function wrapUpDecision({ turn, hadToolCalls, elapsedMs }) {
    if (!wrapUp || !firstWriteSeen || wrapUpFinished) return null;
    if (wrapUpNudgedAt != null) {
      const finish = !hadToolCalls
        ? 'wrap-up-finished'
        : (now() - wrapUpNudgedAt >= wrapUp.graceMs ? 'wrap-up-limit' : null);
      if (!finish) return null;
      wrapUpFinished = true;
      log.info('Governor complete: wrap-up', { sessionId, turn, reason: finish, trigger: wrapUpTrigger });
      return { action: 'complete', reason: finish };
    }
    // A turn without tool calls is either a finish or a stall the text-only
    // rules own; the wrap-up nudge interrupts active work only.
    if (!hadToolCalls) return null;
    const trigger = wrapUpTriggerNow(elapsedMs);
    if (!trigger) return null;
    wrapUpTrigger = trigger;
    wrapUpNudgedAt = now();
    log.info('Governor nudge: wrap-up', {
      sessionId, turn, trigger, elapsedMs, files: writtenPaths.size, stallNudges,
    });
    return nudge({ turn, reason: 'wrap-up', nudge: WRAP_UP_NUDGE });
  }

  return {
    get startedAt() { return startedAt; },
    /** True iff the governor will actually inspect turns. */
    get enabled() { return enabled; },

    /**
     * Examine a finished turn and decide what the loop should do next.
     *
     * Called AFTER tool execution but BEFORE the loop's continue/return
     * decision. The agent loop hands us:
     *   turn:               turn index
     *   assistantContent:   the model's visible text (thinking already stripped)
     *   toolCalls:          accumulator from this turn (array, possibly empty)
     *   finishReason:       provider-reported finish reason (best-effort)
     *
     * Returns one of:
     *   { action: 'passthrough' }
     *   { action: 'continue', nudge, reason, nudgeCount }
     *   { action: 'complete', reason }
     *   { action: 'stop',     reason }
     */
    /** Called by the agent loop when it injects queued steering messages. */
    onSteering({ sources } = {}) {
      recordSteeringTelemetry({ sources });
    },

    onTurnEnd({ turn, assistantContent, toolCalls, toolResults, finishReason, thinkingChars = 0 }) {
      const calls = Array.isArray(toolCalls) ? toolCalls.filter((c) => c != null) : [];
      const results = Array.isArray(toolResults) ? toolResults : [];
      recordLoopTelemetry({ turn, calls, thinkingChars });

      const guardStop = loopGuards({ turn, calls, results });
      if (guardStop) return guardStop;
      if (!enabled) return { action: 'passthrough' };

      const trimmed = (assistantContent || '').trim();
      const sig = trimmed.slice(0, REPEAT_OUTPUT_THRESHOLD);
      const hadToolCalls = calls.length > 0;
      const madeProgress = calls.some((c) => {
        const name = c?.function?.name ?? c?.name;
        // A backend call answered with the platform-unavailable directive
        // neither failed (the model did nothing wrong) nor moved the build.
        if (isBackendUnavailableResult(results.find((r) => r?.tool_call_id === c?.id))) return false;
        if (name && PROGRESS_TOOLS.has(name)) {
          // Moving a checklist is useful only after implementation has begun.
          // Before the first file mutation it must not reset the anti-stall
          // counters or bookkeeping can consume the whole build budget.
          return name !== 'task_update'
            || firstWriteSeen
            || !isGameScaffold(session?.scaffoldId);
        }
        // Compiling/typechecking/testing what was just written is forward work.
        return isVerificationShell(c);
      });

      const gameElapsedMs = now() - startedAt;
      const cleanNoToolCompletion = !hadToolCalls && !hasPendingWork(session);
      if (isGameScaffold(session?.scaffoldId) && !cleanNoToolCompletion) {
        if (gameElapsedMs >= GAME_EXECUTION_STOP_MS) {
          log.warn('Governor stop: game model execution budget exhausted', {
            sessionId, turn, elapsedMs: gameElapsedMs,
          });
          if (firstInterventionTurn == null) firstInterventionTurn = turn;
          return {
            action: 'stop',
            reason: 'game-execution-budget',
            detail: { elapsedMs: gameElapsedMs, budgetMs: GAME_EXECUTION_STOP_MS },
          };
        }
        if (!gameExecutionBudgetNudged && gameElapsedMs >= GAME_FINISH_NUDGE_MS) {
          gameExecutionBudgetNudged = true;
          log.info('Governor nudge: game model execution nearing budget', {
            sessionId, turn, elapsedMs: gameElapsedMs,
          });
          return nudge({ turn, reason: 'game-execution-budget', nudge: GAME_EXECUTION_BUDGET_NUDGE });
        }
      }

      // Flip the "we've started writing" latch on the first actual file
      // write. This is what gates the no-progress leniency below.
      if (!firstWriteSeen) {
        for (const c of calls) {
          const name = c?.function?.name ?? c?.name;
          if (name && WRITE_TOOLS.has(name)) {
            firstWriteSeen = true;
            log.info('Governor: first file write — strict rules now apply', {
              sessionId, turn, toolName: name,
            });
            break;
          }
        }
      }

      for (const p of collectTouchedPaths(calls)) writtenPaths.add(p);

      // Direct initial builds already tell the model to run codebase:check at
      // most once, and that a green result means it is done. Enforce that
      // contract here instead of asking the model for another turn where open
      // models commonly resume speculative polishing or repeat verification.
      // The platform still owns its independent build, browser QA, and bounded
      // repair, so this shortens model execution without weakening the GUI gate.
      if (
        completeOnSuccessfulScaffoldCheck
        && firstWriteSeen
        // With no task panel, hasPendingWork is vacuously false; the model
        // choosing to RUN its own verification and getting a structured green
        // receipt is the completion signal here. If telemetry shows this
        // fires on builds users immediately follow up as unfinished, tighten
        // it there (code-0ksa) — not by requiring tasks, which would disable
        // completion for every direct build (audit A6 review).
        && !hasPendingWork(session)
        && hasSuccessfulScaffoldCheck(calls, results)
      ) {
        log.info('Governor complete: structured scaffold check passed', {
          sessionId,
          turn,
        });
        return { action: 'complete', reason: 'scaffold-check-passed' };
      }

      const wrapUpResult = wrapUpDecision({ turn, hadToolCalls, elapsedMs: gameElapsedMs });
      if (wrapUpResult) return wrapUpResult;

      // ── Productive turn (real progress tool fired) — the stall run ends.
      if (madeProgress) {
        if (lastStall) {
          log.info('Governor nudge worked', {
            sessionId, turn, prevKind: lastStall.kind, stallNudges,
          });
        }
        stallNudgesAtLastProgress = stallNudges;
        lastStall = null;
        nonProgressTurns = 0;
        lastTurnSignature = sig || null;

        // Track repeated writes/edits to the same file. Models that
        // can't reach a working state often re-write the same file
        // over and over, sometimes with conflicting content. Stop the
        // build before it grinds through 100 turns of the same loop.
        //
        // Progress-aware: real thrash is a SUSTAINED run of edits to one
        // path with nothing else happening. A model legitimately building an
        // app edits home.js, then app.css, then home.js again — spreading
        // work is progress, not a loop. So when a turn touches some files,
        // decay every OTHER file's count; only a file edited turn-after-turn
        // with no other work accumulates toward the cap. Without this, a
        // single-file-heavy scaffold (home.js holds the whole app) tripped
        // the guard during normal iteration and the build was cut off as
        // 'incomplete' before its final polish pass.
        const touched = collectTouchedPaths(calls);
        if (touched.size) {
          for (const key of fileTouchCount.keys()) {
            if (!touched.has(key)) {
              fileTouchCount.set(key, Math.max(0, fileTouchCount.get(key) - 1));
            }
          }
        }
        const fileTouchCap = isGameScaffold(session?.scaffoldId)
          ? MAX_FILE_TOUCHES_GAME
          : MAX_FILE_TOUCHES;
        for (const p of touched) {
          const next = (fileTouchCount.get(p) || 0) + 1;
          fileTouchCount.set(p, next);
          if (next >= fileTouchCap) {
            log.warn('Governor stop: file touched too many times', {
              sessionId, turn, path: p, count: next,
            });
            if (firstInterventionTurn == null) firstInterventionTurn = turn;
            return {
              action: 'stop',
              reason: 'repeat-file-touch',
              detail: { path: p, count: next },
            };
          }
        }

        if (isGameScaffold(session?.scaffoldId)) {
          for (const p of collectFullWritePaths(calls)) {
            const next = (gameFullWriteCount.get(p) || 0) + 1;
            gameFullWriteCount.set(p, next);

            if (next >= MAX_GAME_FULL_WRITES) {
              log.warn('Governor stop: game file fully rewritten too many times', {
                sessionId, turn, path: p, count: next,
              });
              if (firstInterventionTurn == null) firstInterventionTurn = turn;
              return {
                action: 'stop',
                reason: 'game-full-rewrite-limit',
                detail: { path: p, count: next },
              };
            }

            if (next >= GAME_FULL_WRITE_NUDGE_AT && !gameRewriteNudgedPaths.has(p)) {
              gameRewriteNudgedPaths.add(p);
              log.info('Governor nudge: game file repeatedly fully rewritten', {
                sessionId, turn, path: p, count: next,
              });
              return nudge({ turn, reason: 'game-full-rewrite', nudge: gameFullWriteNudge(p) });
            }
          }
        }
        return { action: 'passthrough' };
      }

      // ── Tool calls but no progress (read/list/search/task_create only).
      // Tolerate up to MAX_NON_PROGRESS_TURNS — exploring is sometimes
      // needed — then nudge to commit.
      //
      // Reasoning-model accommodation: a no-tool stall answered with tool
      // calls (any kind) means the nudge landed — the model was thinking
      // between actions, not stalling. Forgive that one stall so the
      // alternating think→act pattern doesn't compound into a premature stop.
      if (hadToolCalls && lastStall?.forgivable) {
        stallNudgesAtLastProgress = Math.min(stallNudges, stallNudgesAtLastProgress + 1);
        lastStall = null;
      }

      // Early-build leniency: BEFORE the first file write, if every
      // tool call this turn is a legitimate setup tool (shell for npm
      // install, backend_provision, task_create, read_file), treat the
      // turn as productive and skip the no-progress accounting. Once
      // the model has written even one file, this exemption lifts and
      // future shell-loops count against the threshold again.
      if (hadToolCalls && !firstWriteSeen) {
        if (isGameScaffold(session?.scaffoldId)) {
          preWriteGameTurns += 1;
          if (preWriteGameTurns >= 2) {
            if (gameFirstWriteNudges >= MAX_GAME_FIRST_WRITE_NUDGES) {
              log.warn('Governor stop: game never started writing', {
                sessionId, turn, gameFirstWriteNudges, preWriteGameTurns,
              });
              return { action: 'stop', reason: 'game-no-first-write', nudgeCount: nudgeReasons.length };
            }
            gameFirstWriteNudges += 1;
            log.info('Governor nudge: game must start writing', {
              sessionId, turn, gameFirstWriteNudges, preWriteGameTurns,
            });
            return nudge({ turn, reason: 'game-first-write', nudge: GAME_FIRST_WRITE_NUDGE });
          }
        }
        const allSetup = calls.every((c) => {
          const name = c?.function?.name ?? c?.name;
          return name && SETUP_TOOLS.has(name);
        });
        if (allSetup) {
          lastTurnSignature = sig || null;
          // Don't count toward non-progress; this is normal prereq work.
          return { action: 'passthrough' };
        }
      }
      if (hadToolCalls) {
        nonProgressTurns += 1;
        lastTurnSignature = sig || null;
        if (nonProgressTurns >= MAX_NON_PROGRESS_TURNS) {
          // Reset so we don't nudge every turn — give the model a few turns
          // after the nudge before checking again.
          nonProgressTurns = 0;
          return stall({ turn, kind: 'no-progress', nudge: NO_PROGRESS_NUDGE, forgivable: false });
        }
        return { action: 'passthrough' };
      }

      // ── Below: no tool calls at all this turn.
      nonProgressTurns = 0;

      // The finish-check nudge asks a direct build to verify once or keep
      // editing. Text back is the model saying it is finished: complete and
      // let the platform's own build/QA judge the app. A second finish-check
      // drove production builds into one more failing check, which the
      // spiral guard then ended as tool-error-spiral and billing as
      // incomplete (session ee79dcab, 2026-10-05). Checked before repeat
      // detection: restating the closing summary is still an answer.
      if (lastStall?.kind === 'finish-check' && firstWriteSeen && !hasPendingWork(session)) {
        log.info('Governor complete: text reply to finish-check', { sessionId, turn, stallNudges });
        lastStall = null;
        return { action: 'complete', reason: 'finish-check-answered' };
      }

      // Repeat detection — same opening as last turn means our nudge
      // (or the model itself) is producing identical output. Stop
      // instead of nudging again — another nudge would just repeat.
      if (sig && lastTurnSignature && sig === lastTurnSignature) {
        log.warn('Governor stop: repeated output across turns', {
          sessionId, turn, sigLen: sig.length,
        });
        if (firstInterventionTurn == null) firstInterventionTurn = turn;
        return { action: 'stop', reason: 'repeated-output', nudgeCount: nudgeReasons.length };
      }
      lastTurnSignature = sig || null;

      // Wrap-up detection — task panel is all completed = healthy
      // completion turn. Let it through.
      if (isWindingDown(session)) {
        return { action: 'passthrough' };
      }

      // A code-changing follow-up may intentionally skip the task workflow.
      // Once it has made a real file mutation and has no outstanding tasks,
      // its closing explanation is completion, not a text-only stall. Initial
      // builds keep the stricter behavior.
      if (allowPostWriteCompletion && firstWriteSeen && !hasPendingWork(session)) {
        return { action: 'passthrough' };
      }

      // Text-only turn (long) — model is monologuing instead of acting. In a
      // taskless direct build after the first write this is usually its
      // closing summary, so route it to the scaffold check instead.
      if (trimmed.length >= MIN_TEXT_FOR_NUDGE) {
        const finishCheck = completeOnSuccessfulScaffoldCheck && firstWriteSeen && !hasPendingWork(session);
        log.info('Governor: text-only turn', {
          sessionId, turn, contentLen: trimmed.length, finishReason: finishReason ?? null,
        });
        return stall({
          turn,
          kind: finishCheck ? 'finish-check' : 'text-only',
          nudge: finishCheck ? FINISH_CHECK_NUDGE : TEXT_ONLY_NUDGE,
          forgivable: true,
        });
      }

      // ── Short or empty turn with no tool calls AND tasks pending —
      // model gave up before finishing. Mirrors Claude Code's
      // tokenBudget continuation nudge: keep working.
      if (hasPendingWork(session)) {
        log.info('Governor: stopped early with pending tasks', {
          sessionId, turn, pendingCount: countPendingTasks(session),
        });
        return stall({ turn, kind: 'stopped-early', nudge: STOPPED_EARLY_NUDGE, forgivable: true });
      }

      // No tasks at all (or all done) and a short text — clean exit.
      return { action: 'passthrough' };
    },

    /** Snapshot for logs / debugging. */
    snapshot() {
      return {
        enabled,
        // The latch lives in the enabled path; the telemetry counter sees
        // every turn, so a guards-only governor still answers truthfully.
        firstWriteSeen: firstWriteSeen || loop.writeCalls > 0,
        stallNudges,
        stallStreak: stallStreak(),
        lastStall: lastStall?.kind ?? null,
        hasSignature: lastTurnSignature != null,
      };
    },

    /**
     * Build-end telemetry summary. Emit at DONE so we can answer
     * "did the harness pay off this build?" without grepping logs.
     * Stable shape — log analysis and any future Convex schema can
     * count on these fields being present even when the governor
     * was off (intervened=false, totals zeroed).
     */
    summary() {
      const nudgesByReason = nudgeReasons.reduce((acc, r) => {
        acc[r] = (acc[r] || 0) + 1;
        return acc;
      }, {});
      return {
        enabled,
        intervened: nudgeReasons.length > 0 || toolFailureCount.size > 0,
        totalNudges: nudgeReasons.length,
        nudgesByReason,
        stallNudges,
        firstInterventionTurn,
        // Files touched ≥3 times — useful for "almost looped" signal
        // even if we didn't actually trip the stop. Surface only
        // entries that count, not the full map.
        hotFiles: Array.from(fileTouchCount.entries())
          .filter(([, c]) => c >= 3)
          .map(([path, count]) => ({ path, count })),
        fullRewriteFiles: Array.from(gameFullWriteCount.entries())
          .filter(([, c]) => c >= 2)
          .map(([path, count]) => ({ path, count })),
        gameExecutionBudgetNudged,
        wrapUp: wrapUp
          ? {
              trigger: wrapUpTrigger,
              nudgedAtMs: wrapUpNudgedAt == null ? null : wrapUpNudgedAt - startedAt,
              finished: wrapUpFinished,
            }
          : null,
        // Same for tool-error spirals that didn't hit the stop threshold.
        flakyTools: Array.from(toolFailureCount.entries())
          .filter(([, c]) => c >= 2)
          .map(([signature, count]) => ({ signature, count })),
        loop: {
          ...loop,
          filesWritten: writtenPaths.size,
          writesPerWriteTurn: loop.writeTurns ? Math.round((loop.writeCalls / loop.writeTurns) * 100) / 100 : null,
        },
      };
    },
  };
}

/**
 * Build a synthetic user message representing the governor's nudge.
 * Tagged with `_governor` so any downstream consumer (chat history
 * export, build-pane filter) can recognize and exclude it.
 */
export function buildNudgeMessage(decision) {
  return {
    role: 'user',
    content: decision.nudge,
    _governor: { kind: 'nudge', reason: decision.reason, nudgeCount: decision.nudgeCount },
  };
}
