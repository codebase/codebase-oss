#!/usr/bin/env node
/**
 * Stripe Setup — creates products + monthly/annual prices in Stripe that
 * mirror the paid tiers on /pricing (starter, builder, pro, teams).
 *
 * Pulls plan rows from Convex when reachable, so the amounts stay in sync
 * with `convex/plans.ts`. Falls back to hardcoded defaults (same numbers
 * as web/app/pricing/page.tsx) when Convex is unreachable.
 *
 * Run:
 *   cd web && node backend/scripts/setup-stripe.mjs            # create
 *   cd web && node backend/scripts/setup-stripe.mjs --dry-run  # preview only
 *
 * Required env:
 *   STRIPE_SECRET_KEY=sk_test_…  or  sk_live_…
 *
 * Optional env:
 *   CONVEX_SELF_HOSTED_URL / NEXT_PUBLIC_CONVEX_URL / CONVEX_URL
 *
 * Output: prints an env var block to paste into .env.local / .env.production.
 * Safe to re-run — prices are only created when missing (matched by lookup_key).
 */
import Stripe from 'stripe';

const DRY_RUN = process.argv.includes('--dry-run');

const STRIPE_KEY = process.env.STRIPE_SECRET_KEY;
if (!STRIPE_KEY) {
  console.error('ERROR: STRIPE_SECRET_KEY is required');
  process.exit(1);
}
const stripe = new Stripe(STRIPE_KEY);

// ─── Plan source ────────────────────────────────────────────────────

// Matches convex/plans.ts priceMonthlyFounderCents / priceAnnualFounderCents.
// Stripe annual prices are billed yearly, so annual cents = founderCentsPerMonth × 12.
const FALLBACK_PLANS = [
  { planId: 'starter', name: 'Starter', monthlyCents: 1600,  annualCentsPerMonth: 1200  },
  { planId: 'builder', name: 'Builder', monthlyCents: 3300,  annualCentsPerMonth: 2500  },
  { planId: 'pro',     name: 'Pro',     monthlyCents: 6500,  annualCentsPerMonth: 4900  },
  { planId: 'teams',   name: 'Teams',   monthlyCents: 19900, annualCentsPerMonth: 14900 },
];

async function loadPlansFromConvex() {
  const url = process.env.CONVEX_SELF_HOSTED_URL
    || process.env.NEXT_PUBLIC_CONVEX_URL
    || process.env.CONVEX_URL;
  if (!url) return null;
  try {
    const { ConvexHttpClient } = await import('convex/browser');
    const { api } = await import('../../convex/_generated/api.js');
    const client = new ConvexHttpClient(url);
    const rows = await client.query(api.plans.list, {});
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const byId = new Map(rows.map((r) => [r.planId, r]));
    const out = [];
    for (const { planId, name } of FALLBACK_PLANS) {
      const row = byId.get(planId);
      if (!row) continue;
      out.push({
        planId,
        name: row.name || name,
        monthlyCents: row.priceMonthlyFounderCents,
        annualCentsPerMonth: row.priceAnnualFounderCents,
      });
    }
    return out.length === 4 ? out : null;
  } catch (err) {
    console.warn(`   ⚠️  Could not load plans from Convex (${err.message}); using fallback numbers.`);
    return null;
  }
}

// ─── Stripe upsert helpers ──────────────────────────────────────────

async function findOrCreateProduct(planId, name) {
  const existing = await stripe.products.search({
    query: `metadata['planId']:'${planId}'`,
    limit: 1,
  });
  if (existing.data[0]) return existing.data[0];
  if (DRY_RUN) return { id: `prod_DRY_${planId}`, name, metadata: { planId } };
  return stripe.products.create({
    name: `Codebase ${name}`,
    metadata: { planId },
  });
}

async function findOrCreatePrice(product, { lookupKey, unitAmount, interval, planId, billingCycle }) {
  const existing = await stripe.prices.list({ lookup_keys: [lookupKey], limit: 1, active: true });
  if (existing.data[0]) return existing.data[0];
  if (DRY_RUN) return { id: `price_DRY_${lookupKey}`, unit_amount: unitAmount, recurring: { interval } };
  return stripe.prices.create({
    product: product.id,
    unit_amount: unitAmount,
    currency: 'usd',
    recurring: { interval },
    lookup_key: lookupKey,
    nickname: `${product.name} — ${billingCycle}`,
    metadata: { planId, billingCycle },
  });
}

// ─── Run ────────────────────────────────────────────────────────────

function fmt(cents) { return `$${(cents / 100).toFixed(2)}`; }

async function main() {
  console.log(`\n💳 Setting up Stripe products / prices${DRY_RUN ? ' (DRY RUN)' : ''}...\n`);

  const plans = (await loadPlansFromConvex()) || FALLBACK_PLANS;
  const source = plans === FALLBACK_PLANS ? 'fallback defaults' : 'Convex plans table';
  console.log(`   Source: ${source}\n`);

  const envLines = [];

  for (const { planId, name, monthlyCents, annualCentsPerMonth } of plans) {
    const annualCents = annualCentsPerMonth * 12;
    console.log(`▶ ${name}  monthly=${fmt(monthlyCents)}/mo  annual=${fmt(annualCentsPerMonth)}/mo (${fmt(annualCents)}/yr)`);

    const product = await findOrCreateProduct(planId, name);

    const monthly = await findOrCreatePrice(product, {
      lookupKey: `codebase_${planId}_monthly`,
      unitAmount: monthlyCents,
      interval: 'month',
      planId,
      billingCycle: 'monthly',
    });
    const annual = await findOrCreatePrice(product, {
      lookupKey: `codebase_${planId}_annual`,
      unitAmount: annualCents,
      interval: 'year',
      planId,
      billingCycle: 'annual',
    });

    console.log(`   monthly price: ${monthly.id}`);
    console.log(`   annual  price: ${annual.id}\n`);

    const keyPlan = planId.toUpperCase();
    envLines.push(`STRIPE_PRICE_${keyPlan}_MONTHLY=${monthly.id}`);
    envLines.push(`STRIPE_PRICE_${keyPlan}_ANNUAL=${annual.id}`);
  }

  console.log('─────────────────────────────────────────────────────────');
  console.log('Paste into .env.local / .env.production:\n');
  for (const line of envLines) console.log(line);
  console.log('\n─────────────────────────────────────────────────────────');
  if (DRY_RUN) console.log('(dry run — no Stripe objects were created)');
  console.log('✅ Done.\n');
}

main().catch((err) => {
  console.error('\n❌ Stripe setup failed:', err.message);
  process.exit(1);
});
