#!/usr/bin/env node
/**
 * Deeper probe for providers that don't expose /models — actually sends
 * a minimal chat completion to verify the key + endpoint work end-to-end.
 * Keeps it to 4 tokens out so the cost is a rounding error per provider.
 */
import 'dotenv/config';
import { PROVIDERS } from '../providers/registry.js';

const GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', DIM = '\x1b[2m', CYAN = '\x1b[36m', RESET = '\x1b[0m';
const env = (a, b) => process.env[a] || (b && process.env[b]);

async function withTimeout(p, ms, label) {
  return Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error(`timeout ${label}`)), ms))]);
}

async function probeOpenAiChat(name, base, key, model) {
  const started = Date.now();
  try {
    const res = await withTimeout(
      fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'hi' }], max_tokens: 4, temperature: 0 }),
      }),
      15_000, `${name} chat`,
    );
    const ms = Date.now() - started;
    const body = await res.text();
    if (!res.ok) return { ok: false, ms, status: res.status, snippet: body.slice(0, 200) };
    const j = JSON.parse(body);
    const out = j.choices?.[0]?.message?.content ?? '(none)';
    return { ok: true, ms, sample: out.slice(0, 40) };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: err.message };
  }
}

async function probeAnthropicChat(name, base, key, model) {
  const started = Date.now();
  try {
    const res = await withTimeout(
      fetch(`${base}/v1/messages`, {
        method: 'POST',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, max_tokens: 4, messages: [{ role: 'user', content: 'hi' }] }),
      }),
      15_000, `${name} messages`,
    );
    const ms = Date.now() - started;
    const body = await res.text();
    if (!res.ok) return { ok: false, ms, status: res.status, snippet: body.slice(0, 200) };
    const j = JSON.parse(body);
    const out = j.content?.[0]?.text ?? '(none)';
    return { ok: true, ms, sample: out.slice(0, 40) };
  } catch (err) {
    return { ok: false, ms: Date.now() - started, error: err.message };
  }
}

const targets = [
  { id: 'minimax-openai', name: 'MiniMax (OpenAI path)', base: 'https://api.minimax.io/v1', keyEnv: 'MINIMAX_API_KEY', model: 'MiniMax-M2.7', mode: 'openai' },
  { id: 'minimax-anthro', name: 'MiniMax (Anthropic path)', base: 'https://api.minimax.io/anthropic', keyEnv: 'MINIMAX_API_KEY', model: 'MiniMax-M2.7', mode: 'anthropic' },
  { id: 'zhipu',          name: 'Z.AI (GLM)',            base: 'https://api.z.ai/api/coding/paas/v4', keyEnv: 'ZHIPU_API_KEY', keyFallback: 'OPENAI_API_KEY', model: 'glm-5.1', mode: 'openai' },
  { id: 'groq',           name: 'Groq',                  base: 'https://api.groq.com/openai/v1', keyEnv: 'GROQ_API_KEY', keyFallback: 'GLUE_API_KEY', model: 'openai/gpt-oss-120b', mode: 'openai' },
];

console.log(`Deep chat probe (4-token responses):\n`);

for (const t of targets) {
  const key = env(t.keyEnv, t.keyFallback);
  if (!key) { console.log(`${CYAN}${t.id.padEnd(18)}${RESET} ${RED}FAIL${RESET}  (no key)\n`); continue; }
  const fn = t.mode === 'anthropic' ? probeAnthropicChat : probeOpenAiChat;
  const r = await fn(t.name, t.base, key, t.model);
  const status = r.ok ? `${GREEN}OK${RESET}` : `${RED}FAIL${RESET}`;
  const latency = r.ms ? `${r.ms}ms` : '—';
  console.log(`${CYAN}${t.id.padEnd(18)}${RESET} ${status}  ${latency}  ${t.name}`);
  if (r.ok) {
    console.log(`  ${DIM}sample: "${r.sample}"${RESET}`);
  } else {
    if (r.status) console.log(`  ${YELLOW}HTTP ${r.status}${RESET}  ${DIM}${r.snippet}${RESET}`);
    if (r.error) console.log(`  ${YELLOW}error: ${r.error}${RESET}`);
  }
  console.log('');
}
