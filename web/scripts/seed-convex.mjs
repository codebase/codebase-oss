#!/usr/bin/env node
/**
 * Convex Seed Script — Seeds plans, model pricing, and OAuth client data.
 *
 * Call internal mutations using the Convex admin key.
 * Run: node scripts/seed-convex.mjs
 *
 * Requires:
 *   CONVEX_SELF_HOSTED_URL, NEXT_PUBLIC_CONVEX_URL, or CONVEX_URL
 *   CONVEX_DEPLOY_KEY (admin key for internal mutations)
 */
import { ConvexHttpClient } from 'convex/browser';
import { api, internal } from '../convex/_generated/api.js';

// ─── Configuration ──────────────────────────────────────────────────

const CONVEX_URL = process.env.CONVEX_SELF_HOSTED_URL
  || process.env.NEXT_PUBLIC_CONVEX_URL
  || process.env.CONVEX_URL;

if (!CONVEX_URL) {
  console.error('ERROR: Set CONVEX_SELF_HOSTED_URL, NEXT_PUBLIC_CONVEX_URL, or CONVEX_URL');
  process.exit(1);
}

const ADMIN_KEY = process.env.CONVEX_SELF_HOSTED_ADMIN_KEY
  || process.env.CONVEX_DEPLOY_KEY;

console.log(`\n🌱 Seeding Convex at: ${CONVEX_URL}\n`);

const client = new ConvexHttpClient(CONVEX_URL);
if (ADMIN_KEY) {
  client.setAdminAuth(ADMIN_KEY);
  console.log('🔑 Admin auth set for internal mutations\n');
}

// ─── Seed Plans ─────────────────────────────────────────────────────

async function seedPlans() {
  console.log('📋 Seeding plans...');
  try {
    const result = await client.mutation(internal.plans.seed, {});
    console.log(`   ✅ Plans seeded: ${result.seeded} plans`);
  } catch (err) {
    console.error(`   ❌ Plans seed failed: ${err.message}`);
  }

  // Verify
  const plans = await client.query(api.plans.list, {});
  console.log(`   📊 Plans in Convex: ${plans.length}`);
  for (const p of plans) {
    console.log(`      • ${p.planId}: ${p.name} ($${(p.priceCents / 100).toFixed(2)}/mo, ${p.anyModelBuilds} any builds, ${p.cheapBuilds} cheap builds, ${p.monthlyCredits} credits)`);
  }
}

// ─── Seed Model Pricing ─────────────────────────────────────────────

async function seedModelPricing() {
  console.log('\n💰 Seeding model pricing...');
  try {
    const result = await client.mutation(internal.modelPricing.seed, {});
    console.log(`   ✅ Model pricing seeded: ${result.seeded} models`);
  } catch (err) {
    console.error(`   ❌ Model pricing seed failed: ${err.message}`);
  }

  // Verify
  const models = await client.query(api.modelPricing.list, {});
  console.log(`   📊 Models in Convex: ${models.length}`);
  for (const m of models) {
    const tag = m.isCheap ? '🟢' : m.isFree ? '🔵' : '🔴';
    console.log(`      ${tag} ${m.modelId} (${m.provider}): $${m.inputCostPerMtok}/$${m.outputCostPerMtok} per Mtok`);
  }
}

// ─── Seed OAuth Client ──────────────────────────────────────────────

async function seedOAuthClient() {
  console.log('\n🔐 Seeding OAuth client...');

  const CLIENT_ID = 'codebase-cli';
  const SCOPES = ['inference', 'projects', 'credits', 'builds:read', 'builds:write'];
  // Idempotent: create when absent, otherwise patch scopes in place so a
  // re-seed actually applies newly-granted scopes (create-if-not-exists silently
  // skipped them, leaving the live client stale).
  const existing = await client.query(api.oauth.getClient, { clientId: CLIENT_ID });
  try {
    if (existing) {
      await client.mutation(internal.oauth.setClientScopes, { clientId: CLIENT_ID, scopes: SCOPES });
      console.log(`   ✅ OAuth client "${CLIENT_ID}" scopes synced: ${SCOPES.join(', ')}`);
    } else {
      await client.mutation(internal.oauth.createClient, {
        clientId: CLIENT_ID,
        name: 'Codebase CLI',
        redirectUris: ['http://127.0.0.1', 'http://localhost'],
        scopes: SCOPES,
      });
      console.log(`   ✅ OAuth client "${CLIENT_ID}" created`);
    }
  } catch (err) {
    console.error(`   ❌ OAuth client seed failed: ${err.message}`);
  }
}

// ─── Run ─────────────────────────────────────────────────────────────

async function main() {
  try {
    await seedPlans();
    await seedModelPricing();
    await seedOAuthClient();
    console.log('\n✅ Seed complete!\n');
  } catch (err) {
    console.error('\n❌ Seed failed:', err.message);
    process.exit(1);
  }
}

main();
