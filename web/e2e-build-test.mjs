#!/usr/bin/env node
/**
 * E2E Build Test — verifies the full build pipeline via WebSocket.
 *
 * Sends a minimal build prompt, tracks message events, and validates
 * that exactly one 'completion' event fires (no duplicate "Build complete" cards).
 *
 * Usage:
 *   node e2e-build-test.mjs [model]
 *   E2E_MODEL=gemini-2.5-flash node e2e-build-test.mjs
 *
 * Environment:
 *   E2E_MODEL  — model to use (default: qwen3.5-flash)
 *   WS_PORT    — backend port (default: 3001)
 */
import WebSocket from 'ws';

const SESSION_ID = `e2e-test-${Date.now()}`;
const MODEL = process.argv[2] || process.env.E2E_MODEL || 'qwen3.5-flash';
const PORT = process.env.WS_PORT || '3001';
const WS_URL = `ws://localhost:${PORT}/ws?sessionId=${SESSION_ID}`;
const PROMPT = 'Create a single index.html file that says Hello World in large centered text. Plain HTML and CSS only, no JavaScript, no frameworks. Keep it minimal.';

const seen = { completion: 0, done: 0, complete: 0, error: 0 };
const messages = [];
let buildStarted = false;
let doneTimeout;
const startTime = Date.now();

function elapsed() { return `${((Date.now() - startTime) / 1000).toFixed(1)}s`; }

function getExitCode() {
  return (seen.completion === 1 && seen.error === 0) ? 0 : 1;
}

function printSummary() {
  console.log('\n═══ DUPLICATE CHECK ═══');
  console.log(`completion events: ${seen.completion} ${seen.completion === 1 ? '✅' : '❌ DUPLICATE'}`);
  console.log(`complete events:   ${seen.complete}`);
  console.log(`done events:       ${seen.done} ${seen.done === 1 ? '✅' : '⚠️  multiple'}`);
  console.log(`error events:      ${seen.error}`);
  console.log(`\nTotal messages:    ${messages.length}`);
  console.log(`Build duration:    ${elapsed()}`);

  if (seen.completion > 1) {
    console.log('\n❌ FAIL: Multiple completion events — user would see duplicate "Build complete" cards');
  } else if (seen.completion === 1 && seen.done >= 1) {
    console.log('\n✅ PASS: Single completion event. Done handler should de-duplicate.');
  } else if (seen.completion === 0 && seen.error === 0) {
    console.log('\n⚠️  No completion event received');
  }
}

const ws = new WebSocket(WS_URL);

ws.on('open', () => {
  console.log(`[${elapsed()}] Connected to ${WS_URL}`);
  console.log(`[${elapsed()}] Setting model to ${MODEL}...`);
  ws.send(JSON.stringify({ type: 'set-model', model: MODEL }));

  setTimeout(() => {
    console.log(`[${elapsed()}] Sending build prompt...`);
    ws.send(JSON.stringify({ type: 'message', message: PROMPT }));
  }, 500);
});

ws.on('message', (raw) => {
  let msg;
  try {
    msg = JSON.parse(raw.toString());
  } catch (e) {
    console.warn(`[${elapsed()}] Parse error:`, e.message, raw.toString().slice(0, 100));
    return;
  }

  const t = msg.type;
  messages.push(t);

  // Log all message types except noisy ones
  if (!['progress', 'token-usage', 'thinking'].includes(t)) {
    console.log(`[${elapsed()}] [${t}] ${JSON.stringify(msg).slice(0, 200)}`);
  }

  switch (t) {
    case 'session-ready':
      console.log(`[${elapsed()}] Session ready: ${msg.sessionId}`);
      break;
    case 'model-changed':
      console.log(`[${elapsed()}] Model set to: ${msg.model}`);
      break;
    case 'assistant-message':
      console.log(`[${elapsed()}] Assistant: ${msg.content?.slice(0, 100)}`);
      break;
    case 'progress':
      if (!buildStarted) {
        buildStarted = true;
        console.log(`[${elapsed()}] Build started`);
      }
      break;
    case 'tool-executing':
      console.log(`[${elapsed()}] Tool: ${msg.toolName} ${msg.progressStep || ''}`);
      break;
    case 'completion':
      seen.completion++;
      console.log(`[${elapsed()}] ✅ COMPLETION #${seen.completion}: ${msg.summary?.slice(0, 120)}`);
      console.log(`   Files: ${msg.files?.length || 0}, Confidence: ${msg.confidence}`);
      break;
    case 'complete':
      seen.complete++;
      console.log(`[${elapsed()}] 🔵 COMPLETE #${seen.complete}`);
      break;
    case 'done':
      seen.done++;
      console.log(`[${elapsed()}] 🏁 DONE #${seen.done}`);
      // Auto-close 2s after first 'done' event
      if (!doneTimeout) {
        doneTimeout = setTimeout(() => {
          console.log(`\n[${elapsed()}] Test complete — closing.`);
          printSummary();
          ws.close();
          process.exit(getExitCode());
        }, 2000);
      }
      break;
    case 'error':
      seen.error++;
      console.log(`[${elapsed()}] ❌ ERROR: ${msg.message || JSON.stringify(msg)}`);
      break;
    case 'questions':
      console.log(`[${elapsed()}] Questions received — skipping...`);
      ws.send(JSON.stringify({ type: 'skipQuestions' }));
      break;
    case 'plan-generated':
      console.log(`[${elapsed()}] Plan generated — approving...`);
      ws.send(JSON.stringify({ type: 'approve-plan' }));
      break;
  }
});

ws.on('error', (err) => {
  console.error(`[${elapsed()}] WS Error:`, err.message);
  if (err.message.includes('ECONNREFUSED')) {
    console.error(`\n❌ Backend not reachable at localhost:${PORT}. Is 'bash dev.sh' running?`);
    process.exit(2);
  }
});

ws.on('close', () => {
  if (doneTimeout) return; // Already handled by doneTimeout
  console.log(`\n[${elapsed()}] Connection closed.`);
  printSummary();
  process.exit(getExitCode());
});

// Timeout after 120s
setTimeout(() => {
  console.log(`\n[${elapsed()}] TIMEOUT — closing.`);
  printSummary();
  ws.close();
  process.exit(getExitCode());
}, 120000);
