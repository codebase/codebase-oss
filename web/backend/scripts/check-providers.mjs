#!/usr/bin/env node
/**
 * Provider health check — hits /v1/models (or equivalent) on every
 * provider in the registry and reports latency, auth status, and
 * whether the model the registry advertises is still listed upstream.
 *
 * Run: `node backend/scripts/check-providers.mjs`
 *
 * Expects .env.local / .env.production to be loaded by whatever launches
 * it. Does NOT print API keys — only masked lengths.
 */

import 'dotenv/config';
import { PROVIDERS } from '../providers/registry.js';

const CYAN = '\x1b[36m', GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', DIM = '\x1b[2m', RESET = '\x1b[0m';

function maskKey(k) {
  if (!k) return '(missing)';
  if (k.length < 10) return '***';
  return `${k.slice(0, 4)}…${k.slice(-3)} (${k.length} chars)`;
}

function env(primary, fallback) {
  return process.env[primary] || (fallback ? process.env[fallback] : undefined);
}

async function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout ${label}`)), ms)),
  ]);
}

async function pingOpenAI(p) {
  const key = env(p.apiKeyEnv, p.apiKeyFallbackEnv);
  const base = env(p.baseUrlEnv, p.baseUrlFallbackEnv) || p.defaultBaseUrl;
  if (!key) return { ok: false, reason: 'no-key', base };

  const started = Date.now();
  try {
    const res = await withTimeout(
      fetch(`${base}/models`, { headers: { Authorization: `Bearer ${key}` } }),
      10_000, `${p.name} /models`,
    );
    const ms = Date.now() - started;
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}`, ms, base, key };
    const data = await res.json();
    const ids = (data.data || data.models || []).map((m) => m.id || m.name).filter(Boolean);
    return { ok: true, ms, base, key, ids };
  } catch (err) {
    return { ok: false, reason: err.message, ms: Date.now() - started, base, key };
  }
}

async function pingAnthropic(p) {
  const key = env(p.apiKeyEnv, p.apiKeyFallbackEnv);
  const base = env(p.baseUrlEnv, p.baseUrlFallbackEnv) || p.defaultBaseUrl;
  if (!key) return { ok: false, reason: 'no-key', base };
  const started = Date.now();
  try {
    const res = await withTimeout(
      fetch(`${base}/v1/models`, {
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      }),
      10_000, `${p.name} /v1/models`,
    );
    const ms = Date.now() - started;
    if (!res.ok) return { ok: false, reason: `HTTP ${res.status}`, ms, base, key };
    const data = await res.json();
    const ids = (data.data || []).map((m) => m.id).filter(Boolean);
    return { ok: true, ms, base, key, ids };
  } catch (err) {
    return { ok: false, reason: err.message, ms: Date.now() - started, base, key };
  }
}

async function check(id, p) {
  const fn = p.protocol === 'anthropic' ? pingAnthropic : pingOpenAI;
  const r = await fn(p);
  const keyShown = maskKey(r.key);
  const base = r.base;
  const latency = r.ms ? `${r.ms}ms` : '—';
  const status = r.ok ? `${GREEN}OK${RESET}` : `${RED}FAIL${RESET}`;
  const reason = r.ok ? '' : `  ${RED}(${r.reason})${RESET}`;

  console.log(`\n${CYAN}${id.padEnd(10)}${RESET} ${p.name}${p.hidden ? ` ${YELLOW}[hidden]${RESET}` : ''}${p.disabled ? ` ${RED}[disabled]${RESET}` : ''}`);
  console.log(`  ${DIM}base ${base}${RESET}`);
  console.log(`  ${DIM}key  ${keyShown}${RESET}`);
  console.log(`  status: ${status}  latency: ${latency}${reason}`);

  if (r.ok) {
    const registered = p.models.map((m) => m.id);
    const missing = registered.filter((m) => !r.ids.some((up) => up === m || up.endsWith(`/${m}`)));
    if (registered.length) {
      console.log(`  ${DIM}registered models: ${registered.join(', ')}${RESET}`);
    }
    if (missing.length) {
      console.log(`  ${YELLOW}not listed upstream: ${missing.join(', ')}${RESET}`);
    }
    // Show upstream models that MATCH our naming patterns so the user can
    // spot new / updated variants to consider adding.
    const interesting = r.ids.filter((u) => /qwen|glm|minimax|gpt-oss|deepseek|gemini|claude|llama/i.test(u));
    if (interesting.length && interesting.length !== registered.length) {
      const preview = interesting.slice(0, 30);
      console.log(`  ${DIM}upstream models of interest (first ${preview.length}/${interesting.length}):${RESET}`);
      preview.forEach((u) => console.log(`    ${u}`));
    }
  }
}

const only = process.argv[2];
const targets = Object.entries(PROVIDERS).filter(([id]) => !only || id === only);
console.log(`Checking ${targets.length} provider(s)…`);
for (const [id, p] of targets) {
  await check(id, p);
}
console.log('');
