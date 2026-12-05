/**
 * Guard-interaction harness — simulated misbehaving models through the REAL
 * agentLoop + REAL governor.
 *
 * The harness has many overlapping guards (repetition limits, governor
 * nudges/stops, file-touch caps, error spirals). Each was added for a specific
 * failure mode, but they interact: a fix that loosens one can silently hand a
 * failure to another, or to none (the stuck_repetition incident of 2026-06-07
 * was exactly such an interaction). These tests pin WHICH guard owns each
 * canonical misbehavior, so any change to the precedence shows up as a diff
 * here instead of a production incident.
 *
 * Rule for new harness work: new guard or new injection → add its scenario +
 * an overlap scenario against its nearest neighbor.
 */
import { describe, it, expect } from 'vitest';
import { AgentEvent } from '../agent/agentLoop.js';
import { agentLoop } from './helpers/advertisedAgentLoop';
import { createGovernor } from '../agent/governor.js';
import { ConversationManager } from '../agent/conversationManager.js';

// ─── Simulated model ───────────────────────────────────────────────────────
// turns: array of per-turn responses; the last repeats forever.
//   { text } → text-only turn; { tools: [{name, args, id?}] } → tool turns.
function simulatedModel(turns: any[]) {
  let call = 0;
  return {
    streamChat() {
      const t = turns[Math.min(call, turns.length - 1)];
      call++;
      return (async function* () {
        if (t.text) {
          yield { choices: [{ delta: { content: t.text }, finish_reason: 'stop' }] };
        } else {
          const tool_calls = t.tools.map((tool: any, i: number) => ({
            index: i,
            id: tool.id || `c${call}_${i}`,
            function: { name: tool.name, arguments: JSON.stringify(tool.args) },
          }));
          yield { choices: [{ delta: { tool_calls }, finish_reason: 'tool_calls' }] };
        }
        yield { choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } };
      })();
    },
  };
}

function freshConversation() {
  const cm = new ConversationManager({ contextWindow: 200_000 });
  cm.setSystemPrompt('sys');
  cm.addMessage({ role: 'user', content: 'build the app' });
  return cm;
}

async function run(turns: any[], {
  handlers = {},
  governorOn = true,
  maxTurns = 12,
  session = null,
  allowPostWriteCompletion = false,
  completeOnSuccessfulScaffoldCheck = false,
}: any = {}) {
  const sess: any = session ?? { sessionId: 'guard-test', tasks: [] };
  const governor = governorOn
    ? createGovernor({
        enabled: true,
        sessionId: sess.sessionId,
        session: sess,
        allowPostWriteCompletion,
        completeOnSuccessfulScaffoldCheck,
      })
    : null;
  const conversation = freshConversation();
  const events: any[] = [];
  const defaultHandlers = {
    write_file: async () => 'OK: wrote file',
    edit_file: async () => 'OK: edited file',
    shell: async () => 'ok\nExit code: 0',
    backend_create_table: async () => 'OK: table created',
    ...handlers,
  };
  for await (const ev of agentLoop({
    provider: simulatedModel(turns),
    model: 'sim',
    conversation,
    tools: [],
    toolHandlers: defaultHandlers,
    maxTurns,
    session: sess,
    governor,
  })) {
    events.push(ev);
  }
  const done = events.find((e) => e.type === AgentEvent.DONE);
  const nudges = events.filter((e) => e.type === AgentEvent.GOVERNOR_NUDGE);
  const stops = events.filter((e) => e.type === AgentEvent.GOVERNOR_STOP);
  return { events, done, nudges, stops, conversation };
}

const LONG = (s: string) =>
  `${s} — this explanation pads past the governor's text-only minimum so the nudge logic engages rather than ignoring a short ack. `.repeat(2);

// ─── Scenarios ─────────────────────────────────────────────────────────────

describe('guard interactions (simulated models, real loop + governor)', () => {
  it('healthy builder: distinct writes then a wrap-up — no guard fires', async () => {
    const { done, nudges, stops } = await run([
      { tools: [{ name: 'write_file', args: { path: 'a.js', content: '1' } }] },
      { tools: [{ name: 'write_file', args: { path: 'b.js', content: '2' } }] },
      { tools: [{ name: 'edit_file', args: { path: 'a.js', old_text: '1', new_text: '3' } }] },
      { text: 'Done. Both files are in place and wired together as requested.' },
    ]);
    expect(done?.reason).toBe('complete');
    expect(nudges).toHaveLength(0);
    expect(stops).toHaveLength(0);
  });

  it('accepts a long follow-up wrap-up after a real edit when no tasks remain', async () => {
    const { done, nudges, stops } = await run([
      { tools: [{ name: 'edit_file', args: { path: 'a.js', old_text: '1', new_text: '2' } }] },
      { text: LONG('The requested narrow edit is complete') },
    ], { allowPostWriteCompletion: true });

    expect(done?.reason).toBe('complete');
    expect(nudges).toHaveLength(0);
    expect(stops).toHaveLength(0);
  });

  it('keeps nudging a follow-up that still has an outstanding task', async () => {
    const tasks = [{ id: 'remaining', status: 'in_progress' }];
    const { nudges } = await run([
      { tools: [{ name: 'edit_file', args: { path: 'a.js', old_text: '1', new_text: '2' } }] },
      { text: LONG('I changed one part but the task is still open') },
    ], {
      allowPostWriteCompletion: true,
      session: { sessionId: 'follow-up-pending-test', tasks },
    });

    expect(nudges[0]?.reason).toBe('text-only');
  });

  it('text-only spammer (varied text): governor nudges, then stops the loop', async () => {
    const { done, nudges } = await run(
      Array.from({ length: 10 }, (_, i) => ({ text: LONG(`I will now plan step ${i}`) })),
    );
    expect(nudges.length).toBeGreaterThanOrEqual(1);
    expect(nudges[0].reason).toBe('text-only');
    expect(String(done?.reason)).toMatch(/^governor_/);
  });

  it('identical-output repeater: repeated-output stop, not a nudge loop', async () => {
    const same = LONG('I would build the page with a header and a form');
    const { done } = await run([{ text: same }, { text: same }, { text: same }]);
    expect(String(done?.reason)).toMatch(/^governor_/);
    expect(String(done?.reason)).toContain('repeated-output');
  });

  it('IDENTICAL-write loop: repetition guard owns it', async () => {
    // Re-issuing the byte-identical write is a true loop. The repetition
    // signature is content-aware, so identical content → same signature →
    // trips TOOL_REPETITION_LIMIT(6).
    const { done } = await run(
      Array.from({ length: 8 }, () => ({
        tools: [{ name: 'write_file', args: { path: 'same.js', content: 'stuck-identical' } }],
      })),
    );
    expect(done?.reason).toBe('governor_stuck-repetition');
  });

  it('DIFFERENT edits to one file are iteration, not a loop (content-aware repetition)', async () => {
    // The recipe-site failure: a model makes several DIFFERENT edits to the
    // main page file while wiring it up (grid, handlers, routing). Before the
    // content-aware fix these tripped repetition (`edit_file:home.js` x6) and
    // killed good builds. Now only identical re-edits count; a closing
    // text turn ends the build cleanly.
    const turns: any[] = Array.from({ length: 6 }, (_, i) => ({
      tools: [{ name: 'edit_file', args: { path: 'src/pages/home.js', old_text: `a${i}`, new_text: `b${i}` } }],
    }));
    turns.push({ text: 'All wired up — the page is complete.' });
    const { done } = await run(turns);
    expect(done?.reason).not.toBe('governor_stuck-repetition');
    expect(done?.reason).not.toBe('repeat-file-touch');
  });

  it('verification command (tsc) re-run during a verify-fix loop is not flagged', async () => {
    // The model runs `npx tsc` after edits to check its work — the command is
    // identical by design. Interleaved with real edits (progress, so the
    // no-progress guard stays quiet), running tsc 7x must NOT trip the
    // repetition guard, which used to fire at the general limit of 6.
    const turns: any[] = [];
    for (let i = 0; i < 7; i++) {
      turns.push({ tools: [{ name: 'edit_file', args: { path: 'home.js', old_text: `a${i}`, new_text: `b${i}` } }] });
      turns.push({ tools: [{ name: 'shell', args: { command: 'npx tsc --noEmit 2>&1' } }] });
    }
    turns.push({ text: 'Types clean — done.' });
    const { done } = await run(turns, { maxTurns: 20 });
    expect(done?.reason).not.toBe('governor_stuck-repetition');
  });

  it('many DIFFERENT edits to ONE file with no other work: governor file-touch cap owns it', async () => {
    // Different content each turn keeps the content-aware repetition guard
    // quiet, and concentrating every edit on ONE file (no other file to relieve
    // the decay) lets the governor's per-FILE touch counter climb to the cap
    // (16) and stop the build. This is the backstop for a model that keeps
    // productively-but-endlessly rewriting a single file.
    const { done } = await run(
      Array.from({ length: 20 }, (_, i) => ({
        tools: [
          i % 2 === 0
            ? { name: 'write_file', args: { path: 'hot.js', content: `v${i}` } }
            : { name: 'edit_file', args: { path: 'hot.js', old_text: `x${i}`, new_text: `y${i}` } },
        ],
      })),
      { maxTurns: 30 },
    );
    expect(String(done?.reason)).toContain('repeat-file-touch');
  });

  it('game full-file rewrite loop is nudged, then stopped before timeout', async () => {
    const { done, nudges, stops } = await run(
      Array.from({ length: 7 }, (_, i) => ({
        tools: [{ name: 'write_file', args: { path: 'src/game.js', content: `game version ${i}` } }],
      })),
      {
        maxTurns: 12,
        session: { sessionId: 'game-rewrite-test', scaffoldId: 'scaffold-game', tasks: [] },
      },
    );

    expect(nudges.map((event) => event.reason)).toContain('game-full-rewrite');
    expect(done?.reason).toBe('governor_game-full-rewrite-limit');
    expect(stops[0]?.detail).toMatchObject({ path: 'src/game.js', count: 4 });
  });

  it('game governor allows targeted edits after its full-rewrite nudge', async () => {
    const turns: any[] = [
      { tools: [{ name: 'write_file', args: { path: 'src/game.js', content: 'game version 1' } }] },
      { tools: [{ name: 'write_file', args: { path: 'src/game.js', content: 'game version 2' } }] },
      { tools: [{ name: 'write_file', args: { path: 'src/game.js', content: 'game version 3' } }] },
      ...Array.from({ length: 8 }, (_, i) => ({
        tools: [{
          name: 'edit_file',
          args: { path: 'src/game.js', old_text: `score${i}`, new_text: `score${i + 1}` },
        }],
      })),
      { text: 'The playable core is verified and complete.' },
    ];
    const { done, nudges } = await run(turns, {
      maxTurns: 16,
      session: { sessionId: 'game-edit-test', scaffoldId: 'scaffold-game', tasks: [] },
    });

    expect(nudges.filter((event) => event.reason === 'game-full-rewrite')).toHaveLength(1);
    expect(done?.reason).toBe('complete');
  });

  it('forces an initial game to write after one orientation turn', async () => {
    const { done, nudges } = await run([
      { tools: [{ name: 'read_file', args: { path: 'src/game.js' } }] },
      { tools: [{ name: 'read_file', args: { path: 'src/AGENTS.md' } }] },
      { tools: [{ name: 'write_file', args: { path: 'src/game.js', content: 'playable game' } }] },
      { text: 'The playable game is complete.' },
    ], {
      session: { sessionId: 'game-first-write-test', scaffoldId: 'scaffold-game', tasks: [] },
    });

    expect(nudges.map((event) => event.reason)).toEqual(['game-first-write']);
    expect(done?.reason).toBe('complete');
  });

  it('does not count task updates as progress before the first file write', async () => {
    const tasks = [{ id: 'game', status: 'pending' }];
    const { nudges } = await run([
      { tools: [{ name: 'task_update', args: { taskId: 'game', status: 'in_progress' } }] },
      { tools: [{ name: 'task_update', args: { taskId: 'game', status: 'in_progress' } }] },
      { tools: [{ name: 'write_file', args: { path: 'src/game.js', content: 'playable game' } }] },
      { text: 'Done.' },
    ], {
      handlers: {
        task_update: async ({ status }: any) => {
          tasks[0].status = status;
          return 'OK';
        },
      },
      session: { sessionId: 'game-task-loop-test', scaffoldId: 'scaffold-game', tasks },
    });

    expect(nudges.map((event) => event.reason)).toContain('game-first-write');
  });

  it('reserves the end of a game build for validation and QA', () => {
    let now = 0;
    const session: any = {
      sessionId: 'game-budget-test',
      scaffoldId: 'scaffold-game',
      tasks: [{ id: 'game', status: 'in_progress' }],
    };
    const governor = createGovernor({
      enabled: true,
      sessionId: session.sessionId,
      session,
      now: () => now,
    });
    const edit = {
      id: 'edit-1',
      function: {
        name: 'edit_file',
        arguments: JSON.stringify({ path: 'src/game.js', old_text: 'a', new_text: 'b' }),
      },
    };

    now = 6 * 60_000 + 1;
    expect(governor.onTurnEnd({
      turn: 12,
      assistantContent: '',
      toolCalls: [edit],
      toolResults: [{ tool_call_id: 'edit-1', output: 'OK' }],
      finishReason: 'tool_calls',
    })).toMatchObject({
      action: 'continue',
      reason: 'game-execution-budget',
    });

    now = 8 * 60_000 + 1;
    expect(governor.onTurnEnd({
      turn: 18,
      assistantContent: '',
      toolCalls: [edit],
      toolResults: [{ tool_call_id: 'edit-1', output: 'OK' }],
      finishReason: 'tool_calls',
    })).toMatchObject({
      action: 'stop',
      reason: 'game-execution-budget',
      detail: { budgetMs: 8 * 60_000 },
    });
  });

  it('allows a clean game completion after the execution budget warning point', () => {
    let now = 0;
    const session: any = {
      sessionId: 'game-complete-test',
      scaffoldId: 'scaffold-game',
      tasks: [{ id: 'game', status: 'completed' }],
    };
    const governor = createGovernor({
      enabled: true,
      sessionId: session.sessionId,
      session,
      now: () => now,
    });

    now = 8 * 60_000 + 1;
    expect(governor.onTurnEnd({
      turn: 10,
      assistantContent: 'The game is complete.',
      toolCalls: [],
      toolResults: [],
      finishReason: 'stop',
    })).toEqual({ action: 'passthrough' });
  });

  it('tool-error spiral (non-shell): governor spiral breaker owns it', async () => {
    const { done } = await run(
      Array.from({ length: 6 }, () => ({
        tools: [{ name: 'backend_create_table', args: { table: 'users' } }],
      })),
      { handlers: { backend_create_table: async () => 'Error: schema rejected' } },
    );
    expect(String(done?.reason)).toContain('tool-error-spiral');
  });

  it('verification re-runs survive past the shell repetition limit (2026-06-07 fix)', async () => {
    // Four identical `npm run codebase:check` calls then a clean finish.
    // Before the fix this died at 3 with stuck_repetition and the governor
    // counted the checks as no-progress. Now: verification commands get the
    // looser limit AND count as progress.
    const { done, nudges } = await run([
      { tools: [{ name: 'write_file', args: { path: 'app.js', content: 'x' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1' } }] },
      { text: 'Verified — the check passes and the build is complete.' },
    ]);
    expect(done?.reason).toBe('complete');
    expect(nudges.filter((n) => n.reason === 'no-progress')).toHaveLength(0);
  });

  it('ends a direct initial build on its first structured green scaffold check', async () => {
    const checkReceipt = 'CODEBASE_CHECK_RESULT=' + JSON.stringify({
      tool: 'codebase:check',
      scaffoldId: 'scaffold-react',
      ok: true,
      counts: { errors: 0, warnings: 0, hints: 0 },
    });
    const { done, nudges, stops } = await run([
      { tools: [{ name: 'write_file', args: { path: 'src/App.tsx', content: 'export default function App() {}' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1 | tail -2' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1 | tail -2' } }] },
    ], {
      completeOnSuccessfulScaffoldCheck: true,
      handlers: { shell: async () => `${checkReceipt}\nExit code: 0` },
    });

    expect(done).toMatchObject({
      reason: 'complete',
      completionReason: 'scaffold-check-passed',
      turns: 2,
    });
    expect(nudges).toHaveLength(0);
    expect(stops).toHaveLength(0);
  });

  it('does not trust a failed scaffold check as completion', async () => {
    const { done } = await run([
      { tools: [{ name: 'write_file', args: { path: 'src/App.tsx', content: 'export default function App() {}' } }] },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1 | tail -2' } }] },
      { text: 'Done.' },
    ], {
      completeOnSuccessfulScaffoldCheck: true,
      handlers: {
        shell: async () => 'CODEBASE_CHECK_RESULT={"ok":false,"counts":{"errors":1}}\nExit code: 1',
      },
    });

    expect(done?.reason).toBe('complete');
    expect(done?.completionReason).toBeUndefined();
    expect(done?.turns).toBe(3);
  });

  it('routes a direct first build closing summary to the scaffold check instead of "act now"', async () => {
    // GUI audit 2026-09-30: a taskless direct build's completion summary got
    // the generic text-only nudge ("MUST call write_file"), so the model kept
    // rewriting finished files until the 15 minute timeout. Nine times.
    const checkReceipt = 'CODEBASE_CHECK_RESULT=' + JSON.stringify({
      ok: true, counts: { errors: 0, warnings: 0, hints: 0 },
    });
    const { done, nudges, conversation } = await run([
      { tools: [{ name: 'write_file', args: { path: 'src/main.js', content: 'app' } }] },
      { text: LONG('The habit tracker is built with streaks and a weekly chart') },
      { tools: [{ name: 'shell', args: { command: 'npm run codebase:check' } }] },
    ], {
      completeOnSuccessfulScaffoldCheck: true,
      handlers: { shell: async () => `${checkReceipt}\nExit code: 0` },
    });

    expect(nudges.map((n) => n.reason)).toEqual(['finish-check']);
    const nudge = conversation.getMessages().find((m: any) => m._governor?.reason === 'finish-check');
    expect(nudge?.content).toContain('codebase:check');
    expect(nudge?.content).not.toMatch(/MUST include at least one tool call/);
    expect(done).toMatchObject({ reason: 'complete', completionReason: 'scaffold-check-passed' });
  });

  it('keeps the generic text-only nudge before the first write of a direct build', async () => {
    const { nudges } = await run([
      { text: LONG('First I will plan the habit tracker layout') },
      { tools: [{ name: 'write_file', args: { path: 'src/main.js', content: 'app' } }] },
      { text: 'Done.' },
    ], { completeOnSuccessfulScaffoldCheck: true });
    expect(nudges.map((n) => n.reason)).toEqual(['text-only']);
  });

  it('does not end on a green scaffold check while declared tasks remain', () => {
    const session: any = {
      sessionId: 'pending-check-test',
      tasks: [{ id: 'ship-it', status: 'in_progress' }],
    };
    const governor = createGovernor({
      enabled: true,
      sessionId: session.sessionId,
      session,
      completeOnSuccessfulScaffoldCheck: true,
    });
    governor.onTurnEnd({
      turn: 0,
      assistantContent: '',
      toolCalls: [{
        id: 'write',
        function: { name: 'write_file', arguments: '{"path":"src/App.tsx","content":"app"}' },
      }],
      toolResults: [{ tool_call_id: 'write', output: 'OK: wrote file' }],
      finishReason: 'tool_calls',
    });

    expect(governor.onTurnEnd({
      turn: 1,
      assistantContent: '',
      toolCalls: [{
        id: 'check',
        function: { name: 'shell', arguments: '{"command":"npm run codebase:check"}' },
      }],
      toolResults: [{
        tool_call_id: 'check',
        output: 'CODEBASE_CHECK_RESULT={"ok":true,"counts":{"errors":0}}',
      }],
      finishReason: 'tool_calls',
    })).toEqual({ action: 'passthrough' });
  });

  // Production session ee79dcab (2026-10-05): a paid direct build wrote its
  // app, answered both finish-check nudges with closing text, and was ended
  // as governor_tool-error-spiral when the second nudge pushed it into one
  // more failing check. Billing then logged it incomplete and charged 0.
  it('a text reply to the finish-check nudge completes a direct build', async () => {
    const failingCheck = { tools: [{ name: 'shell', args: { command: 'npm run codebase:check 2>&1 | tail -2' } }] };
    const { done, nudges, stops } = await run([
      { tools: [{ name: 'write_file', args: { path: 'src/main.js', content: 'app' } }] },
      failingCheck,
      { tools: [{ name: 'edit_file', args: { path: 'src/main.js', old_text: 'app', new_text: 'app2' } }] },
      failingCheck,
      { tools: [{ name: 'read_file', args: { path: 'src/a.js' } }] },
      { tools: [{ name: 'read_file', args: { path: 'src/b.js' } }] },
      { tools: [{ name: 'read_file', args: { path: 'src/c.js' } }] },
      { tools: [{ name: 'edit_file', args: { path: 'src/main.js', old_text: 'app2', new_text: 'app3' } }] },
      { text: LONG('The planner app is complete with drag and drop and a weekly view') },
      { text: LONG('Everything requested is in place and the app is ready to use') },
      failingCheck,
    ], {
      completeOnSuccessfulScaffoldCheck: true,
      maxTurns: 20,
      handlers: {
        shell: async () => 'CODEBASE_CHECK_RESULT={"ok":false,"counts":{"errors":1}}\nExit code: 1',
      },
    });

    expect(nudges.map((n) => n.reason)).toEqual(['no-progress', 'finish-check']);
    expect(stops).toHaveLength(0);
    expect(done).toMatchObject({ reason: 'complete', completionReason: 'finish-check-answered', turns: 10 });
  });

  it('a repeated closing text after the finish-check nudge still completes', async () => {
    const closing = { text: LONG('The habit tracker is complete with streaks') };
    const { done, stops } = await run([
      { tools: [{ name: 'write_file', args: { path: 'src/main.js', content: 'app' } }] },
      closing,
      closing,
    ], { completeOnSuccessfulScaffoldCheck: true });
    expect(stops).toHaveLength(0);
    expect(done).toMatchObject({ reason: 'complete', completionReason: 'finish-check-answered' });
  });

  it('a failing edit retried after the finish-check nudge is still a tool-error spiral', async () => {
    const badEdit = { tools: [{ name: 'edit_file', args: { path: 'src/main.js', old_text: 'nope', new_text: 'x' } }] };
    const { done } = await run([
      { tools: [{ name: 'write_file', args: { path: 'src/main.js', content: 'app' } }] },
      badEdit,
      badEdit,
      badEdit,
    ], {
      completeOnSuccessfulScaffoldCheck: true,
      handlers: { edit_file: async () => 'Error: old_text not found in src/main.js' },
    });
    expect(done?.reason).toBe('governor_tool-error-spiral');
  });

  it('non-verification shell loop still dies at the tight shell limit', async () => {
    const { done } = await run(
      Array.from({ length: 5 }, () => ({
        tools: [{ name: 'shell', args: { command: 'node probe-something.js' } }],
      })),
    );
    expect(done?.reason).toBe('governor_stuck-repetition');
  });

  it('abandoned mid-turn: conversation is left API-valid (dangling calls closed)', async () => {
    const sess: any = { sessionId: 'guard-test', tasks: [] };
    const conversation = freshConversation();
    const gen = agentLoop({
      provider: simulatedModel([
        { tools: [{ name: 'write_file', args: { path: 'x.js', content: '1' } }] },
      ]),
      model: 'sim',
      conversation,
      tools: [],
      toolHandlers: { write_file: async () => 'OK' },
      maxTurns: 5,
      session: sess,
    });
    // Consume until the tool batch is announced, then abandon the generator —
    // the loop's finally must close the unanswered tool_call.
    for await (const ev of gen) {
      if (ev.type === AgentEvent.TOOL_CALLS_START) break;
    }
    const msgs = conversation.getMessages();
    const assistant = msgs.filter((m: any) => m.role === 'assistant' && m.tool_calls).pop() as any;
    expect(assistant).toBeDefined();
    for (const tc of assistant.tool_calls) {
      const answered = msgs.some((m: any) => m.role === 'tool' && m.tool_call_id === tc.id);
      expect(answered).toBe(true);
    }
  });
});
