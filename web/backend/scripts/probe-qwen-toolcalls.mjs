#!/usr/bin/env node
/**
 * Behavioral probe — send each Qwen model a minimal "edit this file"
 * prompt with [shell, edit_file, read_file] registered as tools, and
 * record which tool it picks first.
 *
 * Separates "tool-call format works" from "model behaves well with our
 * typed tools." Qwen 3 is known to bias toward code_interpreter (shell)
 * because that's its canonical trained tool; this probe quantifies how
 * bad that bias is on our registered set so we can decide whether to
 * ship a provider-specific prompt nudge.
 */
import 'dotenv/config';

const GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', DIM = '\x1b[2m', CYAN = '\x1b[36m', RESET = '\x1b[0m';
const env = (a, b) => process.env[a] || (b && process.env[b]);

const tools = [
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: 'Edit a file in the project by replacing old_text with new_text. Use this for all file changes.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path relative to project root' },
          old_text: { type: 'string', description: 'Exact text to find' },
          new_text: { type: 'string', description: 'Text to replace it with' },
        },
        required: ['path', 'old_text', 'new_text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file from the project to inspect its contents.',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'shell',
      description: 'Run a shell command. Use sparingly — only for commands like `npm install`, `git`, build scripts. Never `cat`/`grep`/`sed` files; use read_file instead.',
      parameters: {
        type: 'object',
        properties: { command: { type: 'string' } },
        required: ['command'],
      },
    },
  },
];

const prompt = 'Update the file `src/index.html` to change the `<h1>` text from "Hello" to "Welcome". The file already exists in the project.';

async function probeOne(modelId, base, key) {
  const started = Date.now();
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: modelId,
        messages: [
          { role: 'system', content: 'You are a coding agent with access to tools for reading and editing files, and a shell for commands. Pick the most appropriate tool for the user\'s request.' },
          { role: 'user', content: prompt },
        ],
        tools,
        tool_choice: 'auto',
        temperature: 0,
        max_tokens: 500,
      }),
      signal: AbortSignal.timeout(30_000),
    });
    const ms = Date.now() - started;
    const body = await res.text();
    if (!res.ok) return { ok: false, ms, status: res.status, snippet: body.slice(0, 250) };
    const j = JSON.parse(body);
    const msg = j.choices?.[0]?.message;
    const calls = msg?.tool_calls || [];
    const content = (msg?.content || '').trim();
    const firstTool = calls[0]?.function?.name || null;
    return { ok: true, ms, firstTool, callCount: calls.length, content: content.slice(0, 120), allTools: calls.map((c) => c.function?.name).filter(Boolean) };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: err.message };
  }
}

const targets = [
  { id: 'qwen-3-235b-a22b-instruct-2507', base: 'https://api.cerebras.ai/v1', keyEnv: 'CEREBRAS_API_KEY' },
  { id: 'qwen3.6-max-preview',            base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyEnv: 'QWEN_API_KEY' },
  { id: 'qwen3.6-plus',                   base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyEnv: 'QWEN_API_KEY' },
  { id: 'qwen3.6-27b',                    base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyEnv: 'QWEN_API_KEY' },
  { id: 'qwen3.6-35b-a3b',                base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyEnv: 'QWEN_API_KEY' },
  { id: 'qwen3.6-flash',                  base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyEnv: 'QWEN_API_KEY' },
  { id: 'qwen3-coder-next',               base: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', keyEnv: 'QWEN_API_KEY' },
];

console.log('Qwen tool-choice behavioral probe\n');
console.log(`${DIM}prompt: "${prompt}"${RESET}`);
console.log(`${DIM}tools registered: edit_file, read_file, shell${RESET}`);
console.log(`${DIM}expected "good" pick: edit_file (or read_file first)${RESET}\n`);

for (const t of targets) {
  const key = env(t.keyEnv);
  if (!key) {
    console.log(`${CYAN}${t.id.padEnd(40)}${RESET} ${YELLOW}skipped (no key)${RESET}\n`);
    continue;
  }
  const r = await probeOne(t.id, t.base, key);
  if (!r.ok) {
    console.log(`${CYAN}${t.id.padEnd(40)}${RESET} ${RED}FAIL${RESET}  ${r.ms}ms`);
    if (r.status) console.log(`  HTTP ${r.status}  ${DIM}${r.snippet}${RESET}`);
    if (r.error) console.log(`  ${DIM}${r.error}${RESET}`);
    console.log('');
    continue;
  }
  const goodPick = r.firstTool === 'edit_file' || r.firstTool === 'read_file';
  const marker = r.firstTool === null ? `${YELLOW}NO TOOL${RESET}` : goodPick ? `${GREEN}${r.firstTool}${RESET}` : `${RED}${r.firstTool}${RESET}`;
  console.log(`${CYAN}${t.id.padEnd(40)}${RESET} ${marker.padEnd(25)} ${r.ms}ms  (${r.callCount} call${r.callCount === 1 ? '' : 's'})`);
  if (r.allTools.length > 1) console.log(`  ${DIM}all: ${r.allTools.join(' → ')}${RESET}`);
  if (!r.firstTool && r.content) console.log(`  ${DIM}text reply: "${r.content}"${RESET}`);
  console.log('');
}
