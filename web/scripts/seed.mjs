#!/usr/bin/env node
/**
 * Seed Script — Populates plans and modelPricing tables in Convex.
 *
 * Usage:
 *   node convex/seed.mjs
 *   node convex/seed.mjs http://127.0.0.1:3232   # custom URL
 */
import { ConvexHttpClient } from 'convex/browser';
import { api } from './_generated/api.js';

const CONVEX_URL = process.argv[2]
  || process.env.NEXT_PUBLIC_CONVEX_URL
  || process.env.CONVEX_SELF_HOSTED_URL
  || 'http://127.0.0.1:3232';

console.log(`🌱 Seeding Convex at ${CONVEX_URL}...\n`);

const client = new ConvexHttpClient(CONVEX_URL);

// ─── Plans (matches PG plans table) ─────────────────────────────────
const PLANS = [
  { planId: 'free',    name: 'Free',    priceCents: 0,    anyModelBuilds: 5,   cheapBuilds: 15,  monthlyCredits: 50 },
  { planId: 'starter', name: 'Starter', priceCents: 1200, anyModelBuilds: 30,  cheapBuilds: 100, monthlyCredits: 2000 },
  { planId: 'builder', name: 'Builder', priceCents: 2500, anyModelBuilds: 100, cheapBuilds: 200, monthlyCredits: 8000 },
  { planId: 'pro',     name: 'Pro',     priceCents: 4900, anyModelBuilds: -1,  cheapBuilds: 0,   monthlyCredits: 25000 },
];

// ─── Model Pricing (matches PG model_pricing table) ─────────────────
const MODELS = [
  // In-house Codebase Auto — MiniMax M2.7 served from our own edge
  { modelId: 'minimax-m2.7',             provider: 'codebase',  inputCostPerMtok: 0.30,  outputCostPerMtok: 1.20,  isCheap: true,  isFree: false },
  // Open weight — cheap
  { modelId: 'qwen3.5-flash',            provider: 'qwen',      inputCostPerMtok: 0.10,  outputCostPerMtok: 0.40,  isCheap: true,  isFree: false },
  { modelId: 'deepseek-v3.2',            provider: 'qwen',      inputCostPerMtok: 0.287, outputCostPerMtok: 0.431, isCheap: true,  isFree: false },
  { modelId: 'MiniMax-M2.7',             provider: 'minimax',   inputCostPerMtok: 0.30,  outputCostPerMtok: 1.20,  isCheap: true,  isFree: false },
  { modelId: 'MiniMax-M2.5',             provider: 'minimax',   inputCostPerMtok: 0.30,  outputCostPerMtok: 1.20,  isCheap: true,  isFree: false },
  // Open weight — medium
  { modelId: 'qwen3.5-plus',             provider: 'qwen',      inputCostPerMtok: 0.40,  outputCostPerMtok: 2.40,  isCheap: false, isFree: false },
  { modelId: 'MiniMax-M2.7-highspeed',   provider: 'minimax',   inputCostPerMtok: 0.60,  outputCostPerMtok: 2.40,  isCheap: false, isFree: false },
  { modelId: 'MiniMax-M2.5-highspeed',   provider: 'minimax',   inputCostPerMtok: 0.60,  outputCostPerMtok: 2.40,  isCheap: false, isFree: false },
  { modelId: 'qwen3.5-397b-a17b',        provider: 'qwen',      inputCostPerMtok: 0.60,  outputCostPerMtok: 3.60,  isCheap: false, isFree: false },
  { modelId: 'glm-5.1',                  provider: 'zhipu',     inputCostPerMtok: 1.00,  outputCostPerMtok: 3.20,  isCheap: false, isFree: false },
  { modelId: 'glm-5-turbo',              provider: 'zhipu',     inputCostPerMtok: 1.20,  outputCostPerMtok: 4.00,  isCheap: false, isFree: false },
  // Corporate — expensive
  { modelId: 'gpt-5.2-codex',            provider: 'openai',    inputCostPerMtok: 1.75,  outputCostPerMtok: 14.00, isCheap: false, isFree: false },
  { modelId: 'claude-sonnet-4-6',        provider: 'anthropic', inputCostPerMtok: 3.00,  outputCostPerMtok: 15.00, isCheap: false, isFree: false },
  { modelId: 'claude-opus-4-6',          provider: 'anthropic', inputCostPerMtok: 5.00,  outputCostPerMtok: 25.00, isCheap: false, isFree: false },
  // Glue layer (internal)
  { modelId: 'openai/gpt-oss-120b',      provider: 'groq',      inputCostPerMtok: 0.15,  outputCostPerMtok: 0.60,  isCheap: true,  isFree: false },
  // Cerebras — actual wholesale per cerebras.ai/pricing (2026-04)
  { modelId: 'llama3.1-8b',              provider: 'cerebras',  inputCostPerMtok: 0.10,  outputCostPerMtok: 0.10,  isCheap: true,  isFree: false },
  { modelId: 'gpt-oss-120b',             provider: 'cerebras',  inputCostPerMtok: 0.35,  outputCostPerMtok: 0.75,  isCheap: true,  isFree: false },
  { modelId: 'zai-glm-4.7',              provider: 'cerebras',  inputCostPerMtok: 2.25,  outputCostPerMtok: 2.75,  isCheap: false, isFree: false },
];

// ─── Seed via public mutations (modelPricing.upsert is public) ──────
async function seedPlans() {
  console.log('📋 Seeding plans...');
  // plans.seed and plans.seedPricingDefaults are internalMutations — we can't
  // call them directly from the HTTP client, but we can verify their output
  // after the operator runs them via the convex CLI.
  const existing = await client.query(api.plans.list, {});
  const hasDisplayFields = existing.some((p) => typeof p.priceMonthlyFullCents === 'number');

  if (existing.length >= 5 && hasDisplayFields) {
    console.log(`  ✓ Plans seeded with display fields (${existing.length} tiers)`);
    return;
  }

  console.log(
    existing.length === 0
      ? `  ⚠ Plans table empty — backfill required`
      : `  ⚠ Plans have ${existing.length} rows but missing display fields — run backfill`,
  );
  console.log('  Run these from web/ to backfill:');
  console.log('    npx convex run plans:seed \'{}\'');
  console.log('    npx convex run plans:seedPricingDefaults \'{}\'');
  return false;
}

async function seedModelPricing() {
  console.log('💰 Seeding model pricing...');
  const existing = await client.query(api.modelPricing.list, {});

  if (existing.length >= MODELS.length) {
    console.log(`  ✓ Model pricing already seeded (${existing.length} models)`);
    return;
  }

  let created = 0;
  let updated = 0;
  for (const model of MODELS) {
    const exists = existing.find(m => m.modelId === model.modelId);
    await client.mutation(api.modelPricing.upsert, model);
    if (exists) updated++;
    else created++;
  }

  console.log(`  ✓ Model pricing seeded: ${created} created, ${updated} updated`);
}

// ─── Register default OAuth client for CLI ──────────────────────────
async function seedOAuthClient() {
  console.log('🔑 Checking OAuth client...');
  const existing = await client.query(api.oauth.getClient, { clientId: 'codebase-cli' });
  if (existing) {
    console.log('  ✓ CLI OAuth client already exists');
    return;
  }

  await client.mutation(api.oauth.createClient, {
    clientId: 'codebase-cli',
    name: 'Codebase CLI',
    redirectUris: ['http://127.0.0.1', 'http://localhost'],
    scopes: ['inference', 'projects', 'credits', 'builds:read', 'builds:write'],
  });
  console.log('  ✓ Created codebase-cli OAuth client');
}

async function main() {
  try {
    await seedPlans();
    await seedModelPricing();
    await seedOAuthClient();

    // Verify
    console.log('\n📊 Verification:');
    const plans = await client.query(api.plans.list, {});
    const models = await client.query(api.modelPricing.list, {});
    const oauth = await client.query(api.oauth.listClients, {});
    console.log(`  Plans:         ${plans.length}`);
    console.log(`  Model pricing: ${models.length}`);
    console.log(`  OAuth clients: ${oauth.length}`);
    console.log('\n✅ Seed complete!');
  } catch (err) {
    console.error('❌ Seed failed:', err.message);
    process.exit(1);
  }
}

main();
