#!/usr/bin/env node
/**
 * Deterministic test for the max-output-tokens escalate→recover ladder in
 * agentLoop.js. Uses a fake provider whose streamChat records the maxTokens
 * it was called with and can be scripted to emit finish_reason:'length' on
 * demand — no network, no real model.
 */
import { agentLoop, AgentEvent } from '../agent/agentLoop.js';
import { ConversationManager } from '../agent/conversationManager.js';

function chunk({ content = null, finish = null, toolCalls = null, usage = null }) {
  const delta = {};
  if (content != null) delta.content = content;
  if (toolCalls) delta.tool_calls = toolCalls;
  return { choices: [{ index: 0, delta, finish_reason: finish }], ...(usage ? { usage } : {}) };
}

/** Build a fake provider driven by a queue of per-turn scripted responses. */
function makeFakeProvider(turns) {
  const calls = [];
  let i = 0;
  return {
    calls,
    async *streamChat({ maxTokens }) {
      calls.push({ maxTokens });
      const spec = turns[Math.min(i, turns.length - 1)];
      i++;
      for (const c of spec) yield c;
    },
  };
}

async function run(name, turns) {
  const provider = makeFakeProvider(turns);
  const conversation = new ConversationManager({ contextWindow: 131072 });
  conversation.addMessage({ role: 'user', content: 'build something' });

  const events = [];
  for await (const ev of agentLoop({
    provider,
    model: 'd4f',
    conversation,
    tools: [],
    toolHandlers: {},
    toolChoice: 'auto',
    maxTurns: 20,
  })) {
    events.push(ev);
  }
  const warns = events.filter((e) => e.type === AgentEvent.WARNING).map((e) => e.kind);
  const done = events.find((e) => e.type === AgentEvent.DONE);
  console.log(`\n## ${name}`);
  console.log('  streamChat maxTokens per call:', provider.calls.map((c) => c.maxTokens ?? 'default'));
  console.log('  warning kinds:', warns.length ? warns : '(none)');
  console.log('  done reason:', done?.reason);
  return { provider, warns, done };
}

let failures = 0;
const assert = (cond, msg) => { if (!cond) { failures++; console.log('  ✗ FAIL:', msg); } else { console.log('  ✓', msg); } };

// Case 1: one length hit, then clean. Expect escalate to 64000 on retry.
{
  const r = await run('Case 1 — single truncation → escalate + recover', [
    [chunk({ content: 'starting...', finish: 'length' })],            // turn 0: truncated
    [chunk({ content: 'all done, no more work', finish: 'stop' })],   // turn 1: clean text → complete
  ]);
  assert(r.provider.calls[0].maxTokens === undefined, 'first call uses default cap');
  assert(r.provider.calls[1].maxTokens === 64000, 'retry escalates to 64000');
  assert(r.warns.includes('max_output_tokens_escalate'), 'emitted escalate warning');
  assert(r.done?.reason === 'complete', 'finished complete');
}

// Case 2: escalated cap STILL overruns → multi-turn recovery directive fires.
{
  const r = await run('Case 2 — escalate then recover-in-pieces', [
    [chunk({ content: 'part one', finish: 'length' })],   // turn 0 truncated → escalate
    [chunk({ content: 'part two', finish: 'length' })],   // turn 1 (64k) still truncated → recovery #1
    [chunk({ content: 'finished', finish: 'stop' })],     // turn 2 clean
  ]);
  assert(r.provider.calls[1].maxTokens === 64000, 'second call at 64000');
  assert(r.warns.filter((k) => k === 'max_output_tokens_escalate').length === 1, 'escalates exactly once');
  assert(r.warns.includes('max_output_tokens_recovery'), 'injected recovery directive');
  assert(r.done?.reason === 'complete', 'finished complete');
}

// Case 3: never truncates → no escalation, default cap throughout.
{
  const r = await run('Case 3 — clean build, ladder dormant', [
    [chunk({ content: 'done immediately', finish: 'stop' })],
  ]);
  assert(r.provider.calls.every((c) => c.maxTokens === undefined), 'default cap used throughout');
  assert(!r.warns.includes('max_output_tokens_escalate'), 'no escalation');
}

console.log(failures === 0 ? '\n=== ALL PASSED ===' : `\n=== ${failures} FAILED ===`);
process.exit(failures === 0 ? 0 : 1);
