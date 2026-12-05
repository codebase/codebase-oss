#!/usr/bin/env node
/**
 * Verbose, traceable build driver. Runs a full agent build turn against
 * any provider/model and streams every WS-level event to stdout in
 * human-readable form, plus a JSONL trace to disk.
 *
 * Uses the same `runBuildTurn()` entrypoint the real WebSocket handler
 * uses, so output faithfully reflects production behavior — not a
 * sanitized mock. Great for regression-testing provider/model changes
 * (primary use case: Qwen 3.6 27B on Cerebras).
 *
 * Usage:
 *   node scripts/test-build.mjs --prompt "Build a counter page" --model qwen3.6-27b
 *   node scripts/test-build.mjs --prompt "make the header blue" --scaffold scaffold-react --follow-up
 *   node scripts/test-build.mjs --prompt "create index.html with hello world" --dir /tmp/custom-proj
 *
 * Flags:
 *   --prompt   <str>     Required. The build prompt to send.
 *   --model    <id>      Model to use (default: qwen3.6-27b).
 *   --user     <id>      Synthetic user ID for cooldown/accounting isolation
 *                        (default: test-build-script).
 *   --scaffold <id>      Scaffold to clone into a fresh tmp dir (default: scaffold-vanilla).
 *                        Options: scaffold-vanilla, scaffold-react, scaffold-next.
 *                        Skipped if --dir is set.
 *   --dir      <path>    Existing project dir (overrides --scaffold).
 *   --follow-up          Mark this build as a follow-up turn (vs initial build).
 *   --keep-dir           Don't delete the temp project dir after the run.
 *   --no-color           Disable ANSI colors in stdout.
 *   --trace    <path>    Where to write JSONL trace (default: /tmp/test-build-<ts>.jsonl).
 *
 * Exit codes:
 *   0  build completed successfully
 *   1  build errored, aborted, or timed out
 *   2  argument / setup error
 */
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { execSync } from 'child_process';

// Load env from the same place PM2 pulls from, in priority order. This is
// before any Anthropic/Cerebras/Qwen module reads process.env so keys land.
const __dirnameBoot = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_BOOT = path.resolve(__dirnameBoot, '..');
// Order: local plaintext first; skip .env.production (contains encrypted
// values that only the PM2 wrapper can decrypt).
const ENV_CANDIDATES = [
  path.resolve(BACKEND_BOOT, '../.env.local'),
  path.resolve(BACKEND_BOOT, '../.env.dev'),
  path.resolve(BACKEND_BOOT, '../.env'),
  path.resolve(BACKEND_BOOT, '.env'),
];
const dotenvCli = process.argv.find((a, i) => process.argv[i - 1] === '--env');
if (dotenvCli) ENV_CANDIDATES.unshift(path.resolve(dotenvCli));
const dotenv = await import('dotenv');
for (const p of ENV_CANDIDATES) {
  try { await fs.access(p); dotenv.config({ path: p }); break; } catch { /* try next */ }
}

import { ConversationManager } from '../agent/conversationManager.js';
import { resolveModel, getContextWindow } from '../providers/registry.js';
import { runBuildTurn, getBuildQueueStats } from '../agent/nativeStreamProcessor.js';
import { sessions } from '../agent/sessionManager.js';
import { stopAll as stopPreviewServers } from '../services/processManager.js';
import { writeAgentsMd } from '../ws/agentsmd.js';
import { buildSystemPrompt } from '../agent/systemPrompt.js';
import { calculateBuildCost } from '../lib/pricing.js';

// ─── ANSI colors ─────────────────────────────────────────────────────────
const useColor = !process.argv.includes('--no-color') && process.stdout.isTTY;
const c = (code, s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : s);
const DIM = (s) => c(2, s);
const BOLD = (s) => c(1, s);
const RED = (s) => c(31, s);
const GREEN = (s) => c(32, s);
const YELLOW = (s) => c(33, s);
const BLUE = (s) => c(34, s);
const MAGENTA = (s) => c(35, s);
const CYAN = (s) => c(36, s);

let shuttingDown = false;

async function stopHarnessPreviews() {
  try {
    await stopPreviewServers();
  } catch (err) {
    console.error(YELLOW(`Preview cleanup failed: ${err.message}`));
  }
}

async function shutdownFromSignal(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.error(YELLOW(`Received ${signal}; stopping preview servers before exit...`));
  await stopHarnessPreviews();
  process.exit(signal === 'SIGINT' ? 130 : 143);
}

process.once('SIGINT', () => { void shutdownFromSignal('SIGINT'); });
process.once('SIGTERM', () => { void shutdownFromSignal('SIGTERM'); });

// ─── Arg parsing (no deps) ───────────────────────────────────────────────
function parseArgs(argv) {
  const args = { flags: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) {
      args[key] = next;
      i++;
    } else {
      args.flags.add(key);
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
if ((!args.prompt && !args.flags.has('sweep')) || args.flags.has('help')) {
  console.error([
    'Usage:',
    '  node scripts/test-build.mjs --prompt "<text>" [--model <id>] [--user <id>] [--scaffold <id>] [--dir <path>] [--follow-up] [--keep-dir] [--no-color] [--full-trace] [--trace <path>]',
    '  node scripts/test-build.mjs --sweep [--model <id> | --models a,b,c] [--scaffolds vanilla,react] [--runs-per-scaffold N] [--label <tag>] [--full-trace]',
    '',
    'Sweep mode iterates models × scaffolds × runs, writing traces to',
    '/tmp/sweep-<label-><iso>/[<model>/]<scaffold>[-runN].jsonl, and appends per-row',
    'rows to docs/benchmarks/sweep-history.csv with model, outcome, tool counts, tokens, elapsed.',
    '',
    '--models a,b,c        run the same matrix per model (cross-model A/B)',
    '--scaffolds a,b       run only those scaffolds (default: all 5)',
    '--runs-per-scaffold N N>1 prints mean ± stdev for each scaffold at the end',
    '--full-trace          also record system prompt, full conversation, git diff per run',
    '--label <tag>         prepended to the sweep dir for tagging A/B runs',
    'Outcome: completed | qa_failed | rolled_back | crashed | no_completion.',
  ].join('\n'));
  process.exit(2);
}

const MODEL = args.model || 'qwen3.6-27b';
const BENCHMARK_USER = args.user || 'test-build-script';
const SCAFFOLD = args.scaffold || 'scaffold-vanilla';
const CUSTOM_DIR = args.dir || null;
const IS_FOLLOW_UP = args.flags.has('follow-up');
const KEEP_DIR = args.flags.has('keep-dir');
const FULL_TRACE = args.flags.has('full-trace');
const TRACE_PATH = args.trace || `/tmp/test-build-${Date.now()}.jsonl`;

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, '..');
const SCAFFOLD_ROOT = path.resolve(BACKEND_DIR, '../scaffolding');

// ─── Trace writer ────────────────────────────────────────────────────────
let traceHandle = null;
async function openTrace() {
  traceHandle = await fs.open(TRACE_PATH, 'w');
}
async function closeTrace() {
  try { await traceHandle?.close(); } catch { /* ignore */ }
}
async function trace(event) {
  if (!traceHandle) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), ...event }) + '\n';
  try { await traceHandle.write(line); } catch { /* ignore */ }
}

// ─── Streaming WS that prints every message ──────────────────────────────
class VerboseWS {
  constructor() {
    this.readyState = 1;
    this.counts = Object.create(null);
    this.firstSeen = Date.now();
    this.toolCalls = [];
    this.files = new Set();
    this.lastUsage = null;
    // Cumulative token totals across every token-usage event in this
    // build. Mirrors `session._buildTokens` on the server side. This is
    // what ends up in the run-end usage payload (and therefore in the
    // sweep CSV) — per-turn lastUsage isn't useful for whole-build cost
    // accounting on multi-turn builds.
    this.totalUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
    this.done = null;
    this.errors = [];
    this.completion = null;    // 'completion' event — platform-level success signal
    this.qaFailed = false;     // done.qaFailed → filesystem validator rejected the build
    this.rolledBack = false;   // repair loop exhausted → pre-build rollback
    this.repairAttempts = 0;
  }

  send(data) {
    let msg;
    try { msg = JSON.parse(data); }
    catch { msg = { type: 'raw', raw: String(data) }; }
    this._handle(msg);
  }

  _handle(m) {
    const type = m.type || 'unknown';
    this.counts[type] = (this.counts[type] || 0) + 1;
    trace({ kind: 'ws', type, payload: m });
    const elapsed = ((Date.now() - this.firstSeen) / 1000).toFixed(1).padStart(5) + 's';
    const tag = DIM(`[${elapsed}]`);

    switch (type) {
      case 'progress':
        console.log(`${tag} ${BLUE('progress')}: ${m.step || ''} ${DIM(m.description || '')}`);
        break;
      case 'tool-executing': {
        const name = m.toolName || 'tool';
        const desc = formatToolArgs(name, m.args || m.arguments);
        this.toolCalls.push({ name, args: m.args || m.arguments, id: m.toolCallId });
        console.log(`${tag} ${CYAN('→ ' + name)} ${desc}`);
        break;
      }
      case 'tool-completed': {
        const name = m.toolName || 'tool';
        const ok = m.error ? RED('FAIL') : GREEN('ok');
        const preview = summarizeToolResult(m.result);
        console.log(`${tag} ${CYAN('← ' + name)} ${ok} ${DIM(preview)}`);
        if (m.error) this.errors.push({ tool: name, error: m.error });
        break;
      }
      case 'file-created':
      case 'file-modified':
      case 'file-deleted': {
        const verb = type.replace('file-', '');
        this.files.add(m.fileName || m.path);
        console.log(`${tag} ${MAGENTA('file')} ${verb} ${m.fileName || m.path}`);
        break;
      }
      case 'thinking-stream':
      case 'thinking':
        // Thinking can be noisy; summarise unless verbose.
        if (m.text && m.text.trim()) {
          const snippet = String(m.text).slice(0, 80).replace(/\n/g, ' ');
          console.log(`${tag} ${DIM('think')} ${DIM(snippet)}${m.text.length > 80 ? DIM('…') : ''}`);
        }
        break;
      case 'token-usage':
        this.lastUsage = m;
        this.totalUsage.inputTokens += Number(m.inputTokens) || 0;
        this.totalUsage.outputTokens += Number(m.outputTokens) || 0;
        this.totalUsage.cachedInputTokens += Number(m.cachedInputTokens) || 0;
        break;
      case 'stream-chunk':
      case 'narration':
        // Skip — too noisy for a trace summary. Still captured in JSONL.
        break;
      case 'error':
        this.errors.push({ message: m.message || m.error });
        console.log(`${tag} ${RED('ERROR')} ${m.message || m.error || JSON.stringify(m)}`);
        break;
      case 'stopped':
        console.log(`${tag} ${YELLOW('STOPPED')} ${m.reason || ''}`);
        break;
      case 'completion':
        this.completion = m;
        if (m.rolledBack) this.rolledBack = true;
        console.log(`${tag} ${GREEN('COMPLETION')} ${m.rolledBack ? RED('(rolled back)') : DIM('files=' + (m.files?.length ?? '?'))}`);
        break;
      case 'repair-started':
        this.repairAttempts = Math.max(this.repairAttempts, m.attempt || 0);
        console.log(`${tag} ${YELLOW('repair')} attempt ${m.attempt}/${m.maxAttempts}: ${(m.issues || []).join(', ').slice(0, 80)}`);
        break;
      case 'repair-completed':
        console.log(`${tag} ${YELLOW('repair')} done — ${m.filesFixed || 0} files fixed`);
        break;
      case 'done':
        this.done = m;
        if (m.qaFailed) this.qaFailed = true;
        console.log(`${tag} ${m.qaFailed ? RED('DONE (QA FAILED)') : GREEN('DONE')} projectId=${m.projectId || '?'}`);
        break;
      default:
        console.log(`${tag} ${DIM(type)}`);
    }
  }
}

function formatToolArgs(name, args) {
  if (!args) return '';
  if (name === 'shell' || name === 'run_shell') return DIM(String(args.command || '').slice(0, 80));
  if (name === 'read_file' || name === 'write_file' || name === 'edit_file' || name === 'multi_edit') {
    return DIM(args.path || args.file_path || '');
  }
  if (name === 'list_files') return DIM(args.path || args.directory || '.');
  if (name === 'search_files' || name === 'grep') return DIM(args.pattern || args.query || '');
  try {
    const json = JSON.stringify(args);
    return DIM(json.length > 80 ? json.slice(0, 80) + '…' : json);
  } catch {
    return '';
  }
}

function summarizeToolResult(r) {
  if (!r) return '';
  if (typeof r === 'string') return r.slice(0, 60).replace(/\n/g, ' ') + (r.length > 60 ? '…' : '');
  if (r.stdout || r.stderr) {
    const out = (r.stdout || r.stderr || '').slice(0, 60).replace(/\n/g, ' ');
    return `exit=${r.exitCode ?? '?'} ${out}${(r.stdout || r.stderr || '').length > 60 ? '…' : ''}`;
  }
  if (r.content || r.text) {
    const s = String(r.content || r.text);
    return s.slice(0, 60).replace(/\n/g, ' ') + (s.length > 60 ? '…' : '');
  }
  try { return JSON.stringify(r).slice(0, 80); } catch { return ''; }
}

// ─── Project setup ───────────────────────────────────────────────────────
async function prepareProject() {
  if (CUSTOM_DIR) {
    const abs = path.resolve(CUSTOM_DIR);
    await fs.access(abs);
    console.log(BOLD('Project:') + ' ' + DIM('using existing ' + abs));
    // Best-effort: capture HEAD so the diff snapshot has an anchor.
    // If the dir isn't a git repo, the diff just stays empty.
    let initialCommit = null;
    try {
      initialCommit = execSync('git rev-parse HEAD', { cwd: abs, encoding: 'utf-8' }).trim();
    } catch { /* not a repo, that's fine */ }
    return { projectDir: abs, fromScaffold: null, cleanup: false, initialCommit };
  }
  const scaffoldDir = path.join(SCAFFOLD_ROOT, SCAFFOLD);
  try { await fs.access(scaffoldDir); }
  catch {
    console.error(RED(`Scaffold not found: ${scaffoldDir}`));
    process.exit(2);
  }
  const tmp = path.join('/tmp', `test-build-${Date.now()}`);
  await fs.mkdir(tmp, { recursive: true });
  execSync(`cp -a ${scaffoldDir}/. ${tmp}/ && rm -rf ${tmp}/node_modules`, { stdio: 'ignore' });
  execSync('git init && git config user.name "TestBuild" && git config user.email "test@local" && git add -A && git commit -m init --allow-empty', {
    cwd: tmp, stdio: 'ignore',
  });
  // Capture the scaffold's initial commit SHA so the end-of-run diff
  // can compare scaffold → final state. Without this anchor the diff
  // resolves against HEAD~1 which doesn't exist after a single commit
  // and silently returns empty.
  const initialCommit = execSync('git rev-parse HEAD', { cwd: tmp, encoding: 'utf-8' }).trim();
  console.log(BOLD('Project:') + ' ' + DIM(`fresh copy of ${SCAFFOLD} at ${tmp}`));
  return { projectDir: tmp, fromScaffold: SCAFFOLD, cleanup: !KEEP_DIR, initialCommit };
}

// Maps scaffoldId → projectType so the validator runs the right checks.
// Without this the harness's session.projectType stays undefined and
// validateBuild defaults to 'static', which then asserts that source
// refs in index.html (like /src/main.js for Vite scaffolds) exist as
// literal files — true for vanilla, false for every bundler scaffold.
// In production the auto-sync at nativeStreamProcessor.js:650 catches
// the 'static' → 'built-frontend' transition, but it only fires from
// 'static', not from undefined; the harness needs to seed correctly.
const SCAFFOLD_PROJECT_TYPE = {
  'scaffold-vanilla': 'static',
  'scaffold-react': 'built-frontend',
  'scaffold-next': 'nextjs',
};

// ─── Session factory ─────────────────────────────────────────────────────
function makeSession(projectDir, scaffoldId) {
  const resolved = resolveModel(MODEL);
  if (!resolved) {
    console.error(RED(`Unknown model: ${MODEL}. Run 'node scripts/check-providers.mjs' to list supported models.`));
    process.exit(2);
  }
  const contextWindow = getContextWindow(MODEL);
  const session = {
    conversation: new ConversationManager({ contextWindow }),
    userId: BENCHMARK_USER,
    sessionId: `test-${Date.now()}`,
    projectId: `proj-${Date.now()}`,
    projectDir,
    scaffoldId,
    projectType: SCAFFOLD_PROJECT_TYPE[scaffoldId] || 'static',
    provider: resolved.provider,
    model: MODEL,
    state: 'idle',
    abortController: null,
    lastActivity: Date.now(),
    wsClients: new Set(),
    originalPrompt: args.prompt,
    qaHistory: [],
    questionCount: 0,
    lastQuestion: null,
    followUpHistory: [],
    chatHistory: [],
    buildCount: IS_FOLLOW_UP ? 1 : 0,
    buildCompleted: IS_FOLLOW_UP,
    // Fields the processor touches when deciding follow-up vs initial.
    appName: 'test-build',
    // Tells buildRepairLoop to skip the HTTP preview check — the
    // harness's temp projects are never registered with the platform's
    // preview router, so the check always 404s and bogusly fails QA.
    // Filesystem-level validation still runs.
    _harnessMode: true,
  };
  sessions.set(session.sessionId, session);
  return session;
}

// ─── Main ────────────────────────────────────────────────────────────────
async function main() {
  console.log(BOLD('═══ test-build ═══'));
  console.log(BOLD('Model:') + ` ${MODEL} ` + DIM(`(${resolveModel(MODEL)?.provider || '?'}, ctx=${getContextWindow(MODEL)})`));
  console.log(BOLD('Prompt:') + ` ${args.prompt}`);
  console.log(BOLD('Follow-up:') + ` ${IS_FOLLOW_UP ? 'yes' : 'no'}`);
  console.log(BOLD('Trace:') + ` ${TRACE_PATH}`);
  console.log('');

  await openTrace();
  await trace({
    kind: 'run-start',
    model: MODEL,
    provider: resolveModel(MODEL)?.provider,
    userId: BENCHMARK_USER,
    prompt: args.prompt,
    isFollowUp: IS_FOLLOW_UP,
    scaffold: CUSTOM_DIR ? null : SCAFFOLD,
  });

  const { projectDir, fromScaffold, cleanup, initialCommit } = await prepareProject();
  const session = makeSession(projectDir, fromScaffold);
  const ws = new VerboseWS();

  // Seed AGENTS.md so the agent has our standard framing.
  try { await writeAgentsMd(session); } catch (err) {
    console.error(YELLOW(`AGENTS.md seed warning: ${err.message}`));
  }

  const t0 = Date.now();
  let turnFinished = false;
  try {
    await runBuildTurn(args.prompt, session, ws);
    turnFinished = !!ws.done && ws.errors.length === 0;
  } catch (err) {
    console.log(RED('Exception: ') + (err.stack || err.message));
    await trace({ kind: 'exception', error: String(err?.stack || err?.message || err) });
  }
  const elapsedS = ((Date.now() - t0) / 1000).toFixed(1);

  // ─── Classify outcome ─────────────────────────────────────────────────
  // Multiple success tiers (coarsest → finest):
  //   crashed       — exception / no done event / WS-level error
  //   qa_failed     — validator rejected (filesystem check failed after repair)
  //   rolled_back   — repair loop gave up, reverted to pre-build commit
  //   completed     — build finished + 'completion' event + no QA fail
  //
  // Harness mode skips the HTTP preview check, so qa_failed here means
  // filesystem-level rejection (missing entry, protected-file deleted,
  // etc.) rather than "preview 404" artifact.
  let outcome;
  if (!turnFinished) outcome = 'crashed';
  else if (ws.rolledBack) outcome = 'rolled_back';
  else if (ws.qaFailed) outcome = 'qa_failed';
  else if (ws.completion) outcome = 'completed';
  else outcome = 'no_completion';
  const ok = outcome === 'completed';

  // ─── Summary ──────────────────────────────────────────────────────────
  console.log('');
  console.log(BOLD('═══ summary ═══'));
  const outcomeColor = ok ? GREEN : (outcome === 'crashed' ? RED : YELLOW);
  console.log(`${BOLD('Outcome:')} ${outcomeColor(outcome)} ${DIM('(' + elapsedS + 's)')}`);
  if (ws.repairAttempts > 0) console.log(`${BOLD('Repair attempts:')} ${ws.repairAttempts}`);
  console.log(`${BOLD('Tool calls:')} ${ws.toolCalls.length}`);
  const byTool = ws.toolCalls.reduce((acc, tc) => { acc[tc.name] = (acc[tc.name] || 0) + 1; return acc; }, {});
  for (const [name, n] of Object.entries(byTool).sort((a, b) => b[1] - a[1])) {
    console.log(`  - ${name.padEnd(16)} ${n}`);
  }
  console.log(`${BOLD('Files touched:')} ${ws.files.size}`);
  for (const f of [...ws.files].slice(0, 20)) console.log(`  - ${f}`);
  if (ws.files.size > 20) console.log(`  - …and ${ws.files.size - 20} more`);
  // Compute build cost from cumulative tokens. Free-tier models
  // (codebase, codebase-qwen) round to $0; paid providers honour
  // their pricing × the cache discount via lib/pricing.js.
  const resolvedForCost = resolveModel(MODEL);
  const costBreakdown = calculateBuildCost({
    pricing: resolvedForCost?.model || {},
    inputTokens: ws.totalUsage.inputTokens,
    cachedInputTokens: ws.totalUsage.cachedInputTokens,
    outputTokens: ws.totalUsage.outputTokens,
    protocol: resolvedForCost?.protocol,
  });
  ws.totalUsage.cost = costBreakdown.cost;

  const u = ws.totalUsage;
  console.log(`${BOLD('Tokens:')} in=${u.inputTokens} out=${u.outputTokens} cached=${u.cachedInputTokens}`);
  console.log(`${BOLD('Cost:')} $${u.cost.toFixed(4)}`);
  if (ws.errors.length > 0) {
    console.log(`${BOLD(RED('Errors:'))} ${ws.errors.length}`);
    for (const e of ws.errors) console.log(`  - ${e.tool ? `[${e.tool}] ` : ''}${e.message || e.error}`);
  }
  const issues = analyzeRun(ws);
  if (issues.length > 0) {
    console.log(`${BOLD(YELLOW('Anti-patterns:'))}`);
    for (const iss of issues) console.log(`  - ${iss}`);
  }
  console.log(`${BOLD('WS event counts:')} ${Object.entries(ws.counts).map(([k, v]) => `${k}=${v}`).join(' ')}`);
  console.log(`${BOLD('Project dir:')} ${projectDir}${cleanup ? DIM(' (will be removed)') : DIM(' (kept)')}`);
  console.log(`${BOLD('Trace file:')} ${TRACE_PATH}`);

  // ─── Full-trace snapshots ─────────────────────────────────────────────
  // When --full-trace is set, record everything needed to forensically
  // reconstruct the build: the system prompt the model was sent, the
  // full conversation transcript (including raw tool calls and
  // assistant text), final session state, and a git diff of what
  // changed on disk. Lifts trace size from ~200KB → ~1-3MB but lets
  // you answer "why did the model do X?" without re-running.
  if (FULL_TRACE) {
    try {
      const sysPrompt = await buildSystemPrompt({
        projectRoot: projectDir,
        scaffoldId: session.scaffoldId,
        originalPrompt: session.originalPrompt,
      });
      await trace({ kind: 'harness:system-prompt', chars: sysPrompt.length, content: sysPrompt });
    } catch (err) {
      await trace({ kind: 'harness:system-prompt-error', error: String(err?.message || err) });
    }
    try {
      const messages = session.conversation?.getMessages?.() || [];
      // One trace event per message keeps the JSONL line-bounded for
      // streaming readers; alternative is one big array event.
      for (let i = 0; i < messages.length; i++) {
        const m = messages[i];
        await trace({ kind: 'harness:conversation', index: i, role: m.role, content: m.content, toolCalls: m.tool_calls || m.toolCalls, toolCallId: m.tool_call_id });
      }
      await trace({ kind: 'harness:conversation-end', count: messages.length });
    } catch (err) {
      await trace({ kind: 'harness:conversation-error', error: String(err?.message || err) });
    }
    try {
      const { execSync } = await import('child_process');
      // Find the post-scaffold anchor by scanning git log for the
      // "scaffold: <id>" commit the backend's scaffoldProject creates
      // right after re-initing the repo. That's the settled scaffold
      // state — everything after it is the build's contribution.
      //
      // Why not the prepareProject anchor? scaffoldProject runs `git
      // init` again inside runBuildTurn, orphaning the harness's
      // pre-build commit. We could special-case but reading the log
      // is robust and works for follow-up runs too.
      let anchor = '';
      try {
        anchor = execSync(
          'git log --format=%H --grep="^scaffold:" -n 1 2>/dev/null || git rev-list --max-parents=0 HEAD 2>/dev/null | head -1',
          { cwd: projectDir, encoding: 'utf-8', timeout: 5_000, shell: '/bin/bash' },
        ).trim();
      } catch { /* leave anchor blank */ }
      // `git diff <anchor>` (no second ref) compares the working tree
      // to the anchor — captures both committed AND uncommitted changes.
      const target = anchor || 'HEAD';
      const stat = execSync(`git diff --stat ${target} 2>/dev/null || true`, {
        cwd: projectDir, encoding: 'utf-8', timeout: 10_000, shell: '/bin/bash',
      }).trim();
      const full = execSync(`git diff ${target} 2>/dev/null || true`, {
        cwd: projectDir, encoding: 'utf-8', timeout: 10_000, maxBuffer: 10 * 1024 * 1024, shell: '/bin/bash',
      });
      await trace({
        kind: 'harness:git-diff',
        anchor,
        anchorSource: anchor === initialCommit ? 'prepareProject-init' : 'scaffold-commit',
        stat,
        full: full.slice(0, 1024 * 1024),
      });
    } catch (err) {
      await trace({ kind: 'harness:git-diff-error', error: String(err?.message || err) });
    }
    await trace({
      kind: 'harness:session-snapshot',
      sessionId: session.sessionId,
      projectId: session.projectId,
      projectType: session.projectType,
      scaffoldId: session.scaffoldId,
      qaReady: session.qaReady,
      lastBuildError: session.lastBuildError ? String(session.lastBuildError).slice(0, 4000) : null,
      lastBuildFailure: session.lastBuildFailure || null,
      buildCount: session.buildCount,
      previewErrorsCount: (session.previewErrors || []).length,
      lastValidationWarnings: session.lastValidationWarnings || [],
    });
  }

  await trace({ kind: 'run-end', ok, outcome, repairAttempts: ws.repairAttempts, elapsedMs: Date.now() - t0, toolCalls: ws.toolCalls.length, files: [...ws.files], usage: ws.totalUsage, errors: ws.errors });
  await closeTrace();
  await stopHarnessPreviews();

  if (cleanup) {
    try { await fs.rm(projectDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  // Queue should drain cleanly; warn if not.
  const stats = getBuildQueueStats();
  if (stats.active > 0 || stats.waiting > 0) {
    console.log(YELLOW(`Queue non-empty at exit: ${JSON.stringify(stats)}`));
  }

  process.exit(ok ? 0 : 1);
}

// ─── Anti-pattern analyzer ───────────────────────────────────────────────
// Heuristics for Qwen/Cerebras-style issues we've seen in practice. These
// aren't failures per se but flag the "model is behaving weirdly" cases
// that typically point at a prompt or tool-selection problem. Feeds the
// "self improve" loop: if the sweep surfaces an anti-pattern on every
// scaffold, that's a global prompt fix; on one, it's that scaffold's
// orientation block.
function analyzeRun(ws) {
  const issues = [];
  const byTool = ws.toolCalls.reduce((a, t) => { a[t.name] = (a[t.name] || 0) + 1; return a; }, {});

  if ((byTool.shell || byTool.run_shell || 0) >= 3) {
    issues.push(`heavy shell use (${byTool.shell || byTool.run_shell}× — model may be defaulting to shell instead of edit_file/write_file)`);
  }
  if ((byTool.read_file || 0) >= 8) {
    issues.push(`over-reading (${byTool.read_file}× read_file — model is spinning, not committing to changes)`);
  }
  if (ws.toolCalls.length === 0) {
    issues.push('no tool calls (model produced text only — check scaffold orientation / tool definitions)');
  }
  if (ws.toolCalls.length > 0 && ws.files.size === 0) {
    issues.push('tool calls but no file changes (read-only loop)');
  }
  // Detect repeated identical tool calls (shell command loops)
  const seen = new Map();
  for (const tc of ws.toolCalls) {
    const argStr = tc.args ? JSON.stringify(tc.args) : '';
    const key = `${tc.name}:${argStr.slice(0, 200)}`;
    seen.set(key, (seen.get(key) || 0) + 1);
  }
  const loopy = [...seen.entries()].filter(([, n]) => n >= 3);
  if (loopy.length > 0) {
    issues.push(`tool-call loop: ${loopy.map(([k, n]) => `${k.split(':')[0]}×${n}`).join(', ')}`);
  }
  if (ws.errors.length > 0) {
    issues.push(`${ws.errors.length} tool/build error(s)`);
  }
  return issues;
}

// ─── Sweep mode ──────────────────────────────────────────────────────────
// Re-exec this same script once per scaffold. We shell out (rather than
// importing main()) because runBuildTurn has module-level queue state and
// session-manager state that isn't designed to be reset between runs in
// the same process. Clean process per run keeps signals unambiguous.
async function runSweep() {
  const ALL_SCAFFOLDS = ['scaffold-vanilla', 'scaffold-react', 'scaffold-next'];
  // --scaffolds vanilla,react runs only those two. Names match with or
  // without the "scaffold-" prefix. Unknown names abort the sweep.
  let SCAFFOLDS = ALL_SCAFFOLDS;
  if (args.scaffolds) {
    const wanted = args.scaffolds.split(',').map(s => s.trim()).map(s => s.startsWith('scaffold-') ? s : `scaffold-${s}`);
    const unknown = wanted.filter(s => !ALL_SCAFFOLDS.includes(s));
    if (unknown.length > 0) {
      console.error(`Unknown scaffold(s): ${unknown.join(', ')}. Valid: ${ALL_SCAFFOLDS.join(', ')}`);
      process.exit(2);
    }
    SCAFFOLDS = wanted;
  }
  const DEFAULT_PROMPTS = {
    // The previous default prompt asked for a theme toggle that the
    // vanilla scaffold already ships (src/theme.js + index.html#theme-toggle
    // + data-theme="auto" + localStorage persistence). The model would
    // correctly read the files, decide "already implemented," and finish
    // with files_touched=0 — counted as a "phantom completion" by post-hoc
    // analysis when it was actually correct behavior. New prompt asks for
    // a feature that's NOT in the scaffold so files_touched=0 actually
    // signals failure.
    'scaffold-vanilla': 'Add a "Recent visits" widget to the home page that records each route the user navigates to in localStorage and shows the last 5 in a small list. Wire it up in src/pages/home.js.',
    'scaffold-react': 'Replace src/App.tsx with a centered counter page: large number, + / - buttons, "reset" link, and a small note "Built with Qwen 3.6 27B" in the footer.',
    'scaffold-next': 'Replace app/page.tsx with a dark-themed hero: big headline "Hello from Qwen 3.6", subtitle, and a single CTA button styled with Tailwind. Keep layout.tsx as-is.',
  };
  const runnerArgs = [];
  if (args.flags.has('keep-dir')) runnerArgs.push('--keep-dir');
  if (args.flags.has('no-color')) runnerArgs.push('--no-color');
  if (args.flags.has('full-trace')) runnerArgs.push('--full-trace');

  // --models qwen3.6-27b,claude-sonnet-4-6 for cross-model sweeps. If
  // unset, falls back to --model (single-model). Each model gets its
  // own subtree of runs in the sweep dir for clean separation.
  let MODELS;
  if (args.models) {
    MODELS = args.models.split(',').map(s => s.trim()).filter(Boolean);
  } else {
    MODELS = [MODEL];
  }

  // Every sweep gets its own timestamped directory so traces from
  // different runs never overwrite each other. Cheap archive — just
  // /tmp, cleared on reboot, but persistent enough to compare the
  // last 5-10 sweeps and good enough for before/after tuning.
  const sweepLabel = (args.label ? String(args.label).replace(/[^\w.-]/g, '-') + '-' : '') + new Date().toISOString().replace(/[:]/g, '-').slice(0, 19);
  const sweepDir = `/tmp/sweep-${sweepLabel}`;
  await fs.mkdir(sweepDir, { recursive: true });
  console.log(`${BOLD('Sweep dir:')} ${sweepDir}`);

  const script = fileURLToPath(import.meta.url);
  const rows = [];
  const sweepStart = Date.now();
  const runsPerScaffold = Math.max(1, parseInt(args['runs-per-scaffold'] || args.runs || '1', 10));

  // Iterate models × scaffolds × runs. When MODELS.length === 1 the
  // model gets no path segment in the trace; for multi-model sweeps
  // each scaffold's traces nest under <sweepDir>/<safeModelId>/.
  const safeId = (m) => m.replace(/[^\w.-]/g, '-');
  for (const model of MODELS) {
    const modelDir = MODELS.length > 1 ? `${sweepDir}/${safeId(model)}` : sweepDir;
    if (MODELS.length > 1) {
      await fs.mkdir(modelDir, { recursive: true });
      console.log(`\n${BOLD(`╭── model: ${model} ──╮`)}`);
    }
    for (const scaffold of SCAFFOLDS) {
      for (let run = 1; run <= runsPerScaffold; run++) {
        const prompt = args.prompt || DEFAULT_PROMPTS[scaffold];
        const suffix = runsPerScaffold > 1 ? `-run${run}` : '';
        const trace = `${modelDir}/${scaffold}${suffix}.jsonl`;
        const label = runsPerScaffold > 1 ? `${scaffold} (run ${run}/${runsPerScaffold})` : scaffold;
        console.log(`\n${BOLD(`━━━ ${MODELS.length > 1 ? model + ' • ' : ''}${label} ━━━`)}`);
        const cmd = ['node', script, '--prompt', prompt, '--scaffold', scaffold, '--trace', trace, '--model', model, ...runnerArgs];
        let exitCode = -1;
        try {
          const { spawnSync } = await import('child_process');
          const r = spawnSync(cmd[0], cmd.slice(1), { stdio: 'inherit', env: process.env });
          exitCode = r.status ?? -1;
        } catch (err) {
          console.error(`spawn failed: ${err.message}`);
        }
        let summary = { toolCalls: 0, files: [], errors: [], usage: null, elapsedMs: 0, outcome: exitCode === 0 ? 'unknown' : 'crashed', repairAttempts: 0 };
        let toolBreakdown = {};
        try {
          const text = await fs.readFile(trace, 'utf-8');
          const lines = text.trim().split('\n').map(l => JSON.parse(l));
          const end = lines.find(l => l.kind === 'run-end');
          if (end) summary = { ...summary, ...end };
          for (const l of lines) {
            if (l.kind === 'ws' && l.type === 'tool-executing') {
              const n = l.payload?.toolName || '?';
              toolBreakdown[n] = (toolBreakdown[n] || 0) + 1;
            }
          }
        } catch { /* ignore */ }
        rows.push({ model, scaffold, run, status: summary.outcome || 'unknown', exitCode, trace, toolBreakdown, ...summary });
      }
    }
  }

  console.log(`\n${BOLD('═══ sweep summary ═══')}`);
  const pad = (s, n) => String(s).padEnd(n);
  const showModel = MODELS.length > 1;
  const cols = (showModel ? pad('model', 22) : '') + pad('scaffold', 18) + pad('run', 5) + pad('outcome', 16) + pad('tools', 7) + pad('shell', 7) + pad('files', 7) + pad('in/out tok', 16) + pad('elapsed', 9) + 'trace';
  console.log(DIM(cols));
  const outcomeColor = (o) => o === 'completed' ? GREEN : (o === 'crashed' ? RED : YELLOW);
  for (const r of rows) {
    const u = r.usage || {};
    const tb = r.toolBreakdown || {};
    console.log(
      (showModel ? pad(r.model || '?', 22) : '') +
      pad(r.scaffold, 18) +
      pad(r.run || 1, 5) +
      outcomeColor(r.status)(pad(r.status, 16)) +
      pad(r.toolCalls || 0, 7) +
      pad(tb.shell || 0, 7) +
      pad((r.files || []).length, 7) +
      pad(`${u.inputTokens ?? '?'}/${u.outputTokens ?? '?'}`, 16) +
      pad(`${((r.elapsedMs || 0) / 1000).toFixed(1)}s`, 9) +
      DIM(r.trace),
    );
  }

  // When runs-per-scaffold > 1, print a per-scaffold aggregate.
  const runs = Math.max(...rows.map(r => r.run || 1));
  if (runs > 1) {
    console.log('');
    console.log(BOLD('per-scaffold aggregates (mean ± stdev):'));
    const byScaffold = {};
    for (const r of rows) (byScaffold[r.scaffold] ||= []).push(r);
    for (const [scaffold, rs] of Object.entries(byScaffold)) {
      const elapsed = rs.map(r => (r.elapsedMs || 0) / 1000);
      const tools = rs.map(r => r.toolCalls || 0);
      const shells = rs.map(r => (r.toolBreakdown?.shell || 0));
      const outcomes = rs.map(r => r.status);
      const meanStdev = (arr) => {
        const m = arr.reduce((a, b) => a + b, 0) / arr.length;
        const v = arr.reduce((a, b) => a + (b - m) ** 2, 0) / arr.length;
        return `${m.toFixed(1)} ± ${Math.sqrt(v).toFixed(1)}`;
      };
      const completed = outcomes.filter(o => o === 'completed').length;
      console.log(`  ${pad(scaffold, 18)} ${completed}/${rs.length} completed — elapsed ${meanStdev(elapsed)}s, tools ${meanStdev(tools)}, shell ${meanStdev(shells)}`);
    }
  }

  // Persist to CSV ledger so timings survive /tmp cleanup and we can
  // chart trends across commits. One row per scaffold per sweep; header
  // written only when the file doesn't exist yet.
  const csvPath = path.resolve(BACKEND_DIR, '../../docs/benchmarks/sweep-history.csv');
  await writeSweepCsv(csvPath, sweepLabel, sweepStart, rows);
  console.log('');
  console.log(BOLD('Sweep dir:') + ' ' + sweepDir);
  console.log(BOLD('Ledger:  ') + ' ' + csvPath);
  console.log(BOLD('Next step:') + ' inspect any FAIL trace, re-run with --prompt tweaks, commit scaffold-specific fixes.');

  // Exit non-zero if any scaffold failed. Individual runs classify success
  // as `completed`; older callers looked for `OK`, which made green sweeps
  // return failure and confused CI/LLM harness loops.
  process.exit(rows.some(r => r.status !== 'completed') ? 1 : 0);
}

/**
 * Append one row per scaffold to the sweep-history CSV. Creates the
 * file with a header on first write; appends otherwise. The git SHA
 * captures which commit the prompt was on for this sweep, so you can
 * tie timing shifts back to specific prompt changes.
 */
async function writeSweepCsv(csvPath, sweepLabel, sweepStart, rows) {
  // Best-effort git SHA — fine for our benchmarks, not fatal if git's
  // absent. Short form keeps the CSV readable.
  let gitSha = 'unknown';
  try {
    const { execSync } = await import('child_process');
    gitSha = execSync('git rev-parse --short HEAD', { cwd: BACKEND_DIR }).toString().trim();
  } catch { /* ignore */ }

  const header = ['sweep_label', 'sweep_started_at', 'git_sha', 'model', 'scaffold', 'run', 'outcome', 'repair_attempts', 'tools_total', 'tools_shell', 'tools_read_file', 'tools_write_file', 'tools_edit_file', 'tools_multi_edit', 'tools_list_files', 'tools_search_files', 'tools_other', 'files_touched', 'input_tokens', 'output_tokens', 'cached_input_tokens', 'cost_usd', 'elapsed_seconds', 'error_count', 'trace_path'].join(',');

  const sweepIso = new Date(sweepStart).toISOString();
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const TRACKED_TOOLS = ['shell', 'read_file', 'write_file', 'edit_file', 'multi_edit', 'list_files', 'search_files'];
  const lines = rows.map((r) => {
    const t = r.toolBreakdown || {};
    const total = Object.values(t).reduce((a, b) => a + b, 0);
    const tracked = TRACKED_TOOLS.reduce((a, name) => a + (t[name] || 0), 0);
    const other = total - tracked;
    const u = r.usage || {};
    return [
      sweepLabel,
      sweepIso,
      gitSha,
      r.model || MODEL,        // per-row, so cross-model sweeps record correctly
      r.scaffold,
      r.run || 1,
      r.status || '',          // outcome: completed / qa_failed / rolled_back / crashed / no_completion
      r.repairAttempts || 0,
      total,
      t.shell || 0,
      t.read_file || 0,
      t.write_file || 0,
      t.edit_file || 0,
      t.multi_edit || 0,
      t.list_files || 0,
      t.search_files || 0,
      other,
      (r.files || []).length,
      u.inputTokens ?? '',
      u.outputTokens ?? '',
      u.cachedInputTokens ?? '',
      u.cost ?? '',
      ((r.elapsedMs || 0) / 1000).toFixed(1),
      (r.errors || []).length,
      r.trace,
    ].map(esc).join(',');
  });

  try {
    await fs.mkdir(path.dirname(csvPath), { recursive: true });
    let exists = true;
    try { await fs.access(csvPath); } catch { exists = false; }
    const out = (exists ? '' : header + '\n') + lines.join('\n') + '\n';
    await fs.appendFile(csvPath, out);
  } catch (err) {
    console.error(YELLOW(`CSV write failed: ${err.message}`));
  }
}

if (args.flags.has('sweep')) {
  await runSweep();
} else {
  main().catch(async (err) => {
    console.error(RED(err.stack || err.message));
    await closeTrace();
    await stopHarnessPreviews();
    process.exit(1);
  });
}
