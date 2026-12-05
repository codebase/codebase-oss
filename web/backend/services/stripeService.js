/**
 * Stripe Billing Service — Q-9
 *
 * Manages Checkout sessions, Customer Portal, and webhook event
 * processing. All plan provisioning goes through credits.upgradePlan
 * so the billing source of truth stays in Convex.
 *
 * Env vars required:
 *   STRIPE_SECRET_KEY                  — sk_test_… or sk_live_…
 *   STRIPE_WEBHOOK_SECRET              — whsec_… (from Stripe Dashboard or CLI)
 *   STRIPE_PRICE_{PLAN}_{CYCLE}        — price IDs, one per tier × cycle:
 *     STRIPE_PRICE_STARTER_MONTHLY, STRIPE_PRICE_STARTER_ANNUAL
 *     STRIPE_PRICE_BUILDER_MONTHLY, STRIPE_PRICE_BUILDER_ANNUAL
 *     STRIPE_PRICE_PRO_MONTHLY,     STRIPE_PRICE_PRO_ANNUAL
 *     STRIPE_PRICE_TEAMS_MONTHLY,   STRIPE_PRICE_TEAMS_ANNUAL
 *   Legacy STRIPE_PRICE_{PLAN} is still read as a monthly fallback.
 *   NEXT_PUBLIC_APP_URL                — base URL for success/cancel redirects
 */
import { convexMutation, convexQuery } from '../lib/convexClient.js';
import { env, requireEnv } from '../lib/env.js';
import { readRotatingSecret } from '../lib/rotatingSecret.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serviceDir = path.dirname(fileURLToPath(import.meta.url));
const WEBHOOK_SECRET_FILES = [
  path.resolve(serviceDir, '../../.env.local'),
  path.resolve(serviceDir, '../.env.local'),
];

let _stripe = null;

async function getStripe() {
  if (!_stripe) {
    const key = requireEnv('STRIPE_SECRET_KEY', 'Stripe billing');
    const { default: Stripe } = await import('stripe');
    _stripe = new Stripe(key);
  }
  return _stripe;
}

// Lazy-load Convex API. Billing writes (users.patchByExternalId,
// credits.upgradePlan, credits.resetPeriod) are internalMutations so
// they're callable only with the backend's admin auth — never from a
// browser that happens to know NEXT_PUBLIC_CONVEX_URL.
let _api = null;
let _internal = null;
async function getApi() {
  if (!_api) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _api = mod.api;
      _internal = mod.internal;
    } catch { /* not generated yet */ }
  }
  return _api;
}
async function getInternal() {
  if (!_internal) await getApi();
  return _internal;
}

// ─── Plan → Stripe price mapping ────────────────────────────────────

// Each plan has a monthly and an annual price. The legacy single-price env
// (STRIPE_PRICE_STARTER) acts as a monthly fallback so existing .env files
// keep working until the new vars are populated.
const PLAN_PRICE_MAP = {
  starter: {
    monthly: () => env.STRIPE_PRICE_STARTER_MONTHLY || env.STRIPE_PRICE_STARTER,
    annual:  () => env.STRIPE_PRICE_STARTER_ANNUAL,
  },
  builder: {
    monthly: () => env.STRIPE_PRICE_BUILDER_MONTHLY || env.STRIPE_PRICE_BUILDER,
    annual:  () => env.STRIPE_PRICE_BUILDER_ANNUAL,
  },
  pro: {
    monthly: () => env.STRIPE_PRICE_PRO_MONTHLY || env.STRIPE_PRICE_PRO,
    annual:  () => env.STRIPE_PRICE_PRO_ANNUAL,
  },
  teams: {
    monthly: () => env.STRIPE_PRICE_TEAMS_MONTHLY,
    annual:  () => env.STRIPE_PRICE_TEAMS_ANNUAL,
  },
};

const PRICE_PLAN_MAP = {};  // populated lazily from PLAN_PRICE_MAP
function priceToPlan(priceId) {
  if (Object.keys(PRICE_PLAN_MAP).length === 0) {
    for (const [plan, cycles] of Object.entries(PLAN_PRICE_MAP)) {
      for (const getter of Object.values(cycles)) {
        const pid = getter();
        if (pid) PRICE_PLAN_MAP[pid] = plan;
      }
    }
  }
  return PRICE_PLAN_MAP[priceId] ?? null;
}

// ─── One-time credit top-up packs ───────────────────────────────────
// Credit amounts are authoritative here (server-trusted); the Stripe price id
// per pack comes from env. A pack is offered only when its price id is set, so
// the feature stays dark until the operator configures Stripe prices.
// `priceUsd` is the DISPLAY price only — the actual charge is the Stripe price
// (STRIPE_PRICE_TOPUP_*). Keep this in sync with what you set in Stripe.
export const CREDIT_PACKS = {
  // Preserve old Checkout metadata so an already-paid purchase keeps its grant.
  small:  { priceId: () => env.STRIPE_PRICE_TOPUP_SMALL,  credits: 5000,  priceUsd: 5,  label: '5,000 credits', legacy: true },
  medium: { priceId: () => env.STRIPE_PRICE_TOPUP_MEDIUM, credits: 12000, priceUsd: 12, label: '12,000 credits', legacy: true },
  large:  { priceId: () => env.STRIPE_PRICE_TOPUP_LARGE,  credits: 30000, priceUsd: 25, label: '30,000 credits', legacy: true },
  starter_v2: { priceId: () => env.STRIPE_PRICE_TOPUP_STARTER_V2, credits: 1000, priceUsd: 5, label: '1,000 credits' },
  standard_v2: { priceId: () => env.STRIPE_PRICE_TOPUP_STANDARD_V2, credits: 2500, priceUsd: 10, label: '2,500 credits' },
  value_v2: { priceId: () => env.STRIPE_PRICE_TOPUP_VALUE_V2, credits: 7500, priceUsd: 25, label: '7,500 credits' },
  plus_v2: { priceId: () => env.STRIPE_PRICE_TOPUP_PLUS_V2, credits: 17500, priceUsd: 50, label: '17,500 credits' },
  max_v2: { priceId: () => env.STRIPE_PRICE_TOPUP_MAX_V2, credits: 40000, priceUsd: 100, label: '40,000 credits' },
};

/** Packs available for purchase (price id configured). Never leaks the price id. */
export function listCreditPacks() {
  return Object.entries(CREDIT_PACKS)
    .filter(([, p]) => !p.legacy && !!p.priceId())
    .map(([id, p]) => ({ id, credits: p.credits, priceUsd: p.priceUsd, label: p.label }));
}

/**
 * Create a Stripe Checkout Session (mode=payment) for a one-time credit pack.
 * No deterministic idempotency key: buying the same pack again is legitimate;
 * the grant is made exactly-once downstream by addCredits (keyed on session id).
 */
export async function createTopupCheckout(userId, email, packId) {
  const pack = CREDIT_PACKS[packId];
  const priceId = pack?.priceId();
  if (!pack || pack.legacy || !priceId) throw new Error(`Unknown or unconfigured credit pack: ${packId}`);

  const stripe = await getStripe();
  const appUrl = env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  const api = await getApi();
  let stripeCustomerId;
  if (api) {
    const user = await convexQuery((await getInternal()).users.getByExternalIdInternal, { externalId: userId });
    stripeCustomerId = user?.stripeCustomerId;
  }

  const sessionParams = {
    mode: 'payment',
    // Credit grants currently happen on checkout.session.completed only.
    // Keep payment immediate until async_payment_succeeded is implemented.
    payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    success_url: `${appUrl}/settings?topup=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/settings?topup=cancelled`,
    client_reference_id: userId,
    metadata: { type: 'topup', userId, packId },
  };
  if (stripeCustomerId) sessionParams.customer = stripeCustomerId;
  else if (email) sessionParams.customer_email = email;

  const session = await stripe.checkout.sessions.create(sessionParams);
  return { url: session.url, sessionId: session.id };
}

// ─── Checkout ───────────────────────────────────────────────────────

/**
 * Where Stripe returns a subscription buyer. Success lands on the existing
 * /checkout/success page (which also records the pricing_conversion event);
 * cancel returns to the plan they were buying with a no-charge notice.
 */
export function subscriptionCheckoutReturnUrls(appUrl, planId, cycle) {
  const plan = encodeURIComponent(planId);
  return {
    success_url: `${appUrl}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${appUrl}/checkout?plan=${plan}&cycle=${cycle}&billing=cancelled`,
  };
}

/**
 * Create a Stripe Checkout Session for a plan upgrade.
 * Returns the session URL for client-side redirect.
 * billingCycle defaults to 'monthly' for back-compat with legacy callers.
 */
export async function createCheckoutSession(userId, email, planId, billingCycle = 'monthly') {
  const stripe = await getStripe();
  const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
  const planCycles = PLAN_PRICE_MAP[planId];
  if (!planCycles) throw new Error(`No Stripe price mapped for plan: ${planId}`);
  const priceId = planCycles[cycle]?.();
  if (!priceId) throw new Error(`STRIPE_PRICE_${planId.toUpperCase()}_${cycle.toUpperCase()} env var not set`);

  const appUrl = env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  // Look up existing Stripe customer to avoid duplicates
  const api = await getApi();
  let stripeCustomerId;
  let stripeSubscriptionId;
  if (api) {
    const user = await convexQuery((await getInternal()).users.getByExternalIdInternal, { externalId: userId });
    stripeCustomerId = user?.stripeCustomerId;
    stripeSubscriptionId = user?.stripeSubscriptionId;
  }

  if (stripeSubscriptionId) {
    const existing = await stripe.subscriptions.retrieve(stripeSubscriptionId);
    if (!['canceled', 'incomplete_expired'].includes(existing.status)) {
      const err = new Error('An active Stripe subscription already exists');
      err.code = 'active_subscription_exists';
      throw err;
    }
  }

  const sessionParams = {
    mode: 'subscription',
    payment_method_types: ['card'],
    line_items: [{ price: priceId, quantity: 1 }],
    ...subscriptionCheckoutReturnUrls(appUrl, planId, cycle),
    client_reference_id: userId,
    metadata: { userId, planId, billingCycle: cycle },
    subscription_data: {
      metadata: { userId, planId, billingCycle: cycle },
    },
  };

  if (stripeCustomerId) {
    sessionParams.customer = stripeCustomerId;
  } else if (email) {
    sessionParams.customer_email = email;
  }

  // Creating a hosted Checkout session does not charge the customer. Keep this
  // retryable instead of reusing a stale completed/cancelled session URL;
  // the UI disables double-submit and the route is rate limited.
  const session = await stripe.checkout.sessions.create(sessionParams);
  return { url: session.url, sessionId: session.id };
}

// ─── Customer Portal ────────────────────────────────────────────────

/**
 * Create a Stripe Billing Portal session so the user can manage their
 * subscription, update payment method, or view invoices.
 */
export async function createPortalSession(stripeCustomerId) {
  const stripe = await getStripe();
  const appUrl = env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';

  const session = await stripe.billingPortal.sessions.create({
    customer: stripeCustomerId,
    return_url: `${appUrl}/settings`,
  });

  return { url: session.url };
}

// ─── Webhook Processing ────────────────────────────────────────────

/**
 * Verify and construct a Stripe webhook event from the raw body.
 */
export async function constructWebhookEvent(rawBody, signature) {
  const stripe = await getStripe();
  // The signing secret is rotated independently of application releases.
  // Prefer the deployment-owned file on every delivery so a PM2 process does
  // not keep verifying against the environment snapshot it started with.
  const secret = readRotatingSecret('STRIPE_WEBHOOK_SECRET', WEBHOOK_SECRET_FILES)
    || requireEnv('STRIPE_WEBHOOK_SECRET', 'Stripe webhook verification');
  return stripe.webhooks.constructEvent(rawBody, signature, secret);
}

/**
 * Process a verified Stripe webhook event.
 * Returns { handled, action } for logging.
 *
 * Idempotency (F09): the dispatch is bracketed by a Convex lookup +
 * insert keyed on event.id. A retried event short-circuits to
 * `duplicate`; a fresh event runs the dispatch and is recorded only
 * after every mutation succeeds, so a partial failure still gets a
 * second chance on Stripe's next retry.
 */
export async function handleWebhookEvent(event) {
  const api = await getApi();
  if (!api) throw new Error('Convex API not available');
  const internal = await getInternal();

  // Claim BEFORE dispatching. Stripe delivers at-least-once, so the old
  // read-then-act shape (byEventId -> handler -> record) let two concurrent
  // retries of the same event.id both pass the check and both run the
  // side effect — credits.resetPeriod is an absolute overwrite, so that
  // granted a second free month. `claim` is a single Convex transaction on
  // one document, so exactly one caller can win.
  if (internal) {
    const claimed = await convexMutation(internal.stripeWebhookEvents.claim, {
      eventId: event.id,
      eventType: event.type,
    });
    if (!claimed?.claimed) {
      return { handled: false, action: 'duplicate', eventId: event.id };
    }
  }

  // Drop the claim so Stripe's retry reprocesses. A claim we fail to release
  // self-expires, so this is best-effort by design.
  const releaseClaim = async () => {
    if (!internal) return;
    try {
      await convexMutation(internal.stripeWebhookEvents.release, { eventId: event.id });
    } catch (err) {
      console.warn('[Stripe] webhook claim release failed', { eventId: event.id, error: err.message });
    }
  };

  let result;
  try {
    switch (event.type) {
      case 'checkout.session.completed':
        result = await onCheckoutCompleted(api, event.data.object, event); break;

      case 'customer.subscription.updated':
        result = await onSubscriptionUpdated(api, event.data.object, event); break;

      case 'customer.subscription.deleted':
        result = await onSubscriptionDeleted(api, event.data.object, event); break;

      case 'invoice.payment_failed':
        result = await onPaymentFailed(api, event.data.object); break;

      case 'invoice.payment_action_required':
        result = await onPaymentActionRequired(api, event.data.object); break;

      case 'invoice.payment_succeeded':
        result = await onPaymentSucceeded(api, event.data.object); break;

      case 'customer.subscription.paused':
        result = await onSubscriptionPaused(api, event.data.object, event); break;

      case 'charge.refunded':
        result = await onChargeRefunded(api, event.data.object); break;

      case 'charge.dispute.created':
        result = await onDisputeCreated(api, event.data.object); break;

      default:
        // Unrecognised event types aren't recorded — that way, if we add
        // a handler later, Stripe replays will exercise it cleanly. Release
        // the claim we just took so the replay isn't swallowed as a duplicate.
        await releaseClaim();
        return { handled: false, action: `ignored:${event.type}` };
    }
  } catch (err) {
    // Failed dispatch: drop the claim so Stripe's retry reprocesses.
    await releaseClaim();
    throw err;
  }

  if (internal) {
    if (result?.handled !== false) {
      // Promote the claim to `processed` in one transaction.
      try {
        await convexMutation(internal.stripeWebhookEvents.markProcessed, { eventId: event.id });
      } catch (err) {
        console.warn('[Stripe] webhook dedupe mark failed', { eventId: event.id, error: err.message });
      }
    } else {
      // Handler declined (e.g. unknown customer) — stay retryable.
      await releaseClaim();
    }
  }

  return result;
}

// ─── Event handlers ─────────────────────────────────────────────────

// ─── billingCycle resolution ────────────────────────────────────────
// Subscription metadata is the primary source (set by createSubscriptionIntent
// and createCheckoutSession). When metadata is missing (e.g. subscriptions
// created via the Stripe dashboard), fall back to deriving from the priceId.
function normalizeCycle(raw) {
  return raw === 'annual' ? 'annual' : raw === 'monthly' ? 'monthly' : null;
}

function cycleFromPriceId(priceId) {
  if (!priceId) return null;
  for (const cycles of Object.values(PLAN_PRICE_MAP)) {
    if (cycles.monthly() === priceId) return 'monthly';
    if (cycles.annual() === priceId) return 'annual';
  }
  return null;
}

export function canProvisionSubscription(status) {
  return status === 'active' || status === 'trialing';
}

export function isPaidCheckoutSession(paymentStatus) {
  return paymentStatus === 'paid' || paymentStatus === 'no_payment_required';
}

export function shouldResetQuotaForInvoice(invoice) {
  return invoice?.billing_reason === 'subscription_cycle';
}

export function isSubscriptionInvoice(invoice) {
  return typeof invoice?.billing_reason === 'string'
    && invoice.billing_reason.startsWith('subscription_');
}

/**
 * Stripe's current period in ms, from a subscription (top-level fields, or the
 * item-level ones newer API versions use) or a renewal invoice's line period.
 * Empty when the object carries none.
 */
export function stripePeriodMs(obj) {
  const item = obj?.items?.data?.[0];
  const line = obj?.lines?.data?.find?.((l) => l?.period?.end);
  const start = obj?.current_period_start ?? item?.current_period_start ?? line?.period?.start;
  const end = obj?.current_period_end ?? item?.current_period_end ?? line?.period?.end;
  if (typeof end !== 'number') return {};
  return {
    ...(typeof start === 'number' ? { periodStart: start * 1000 } : {}),
    periodEnd: end * 1000,
  };
}

// `refill` is for a new subscription only: a mid-period plan change adds the
// grant difference without restarting the period (plan-switch farming).
async function provisionPlanIfChanged(api, internal, userId, planId, billingCycle, {
  force = false,
  refill = false,
  period = {},
} = {}) {
  if (!force) {
    const current = await convexQuery(internal.credits.getBalance, { userId });
    if (current?.planId === planId && current?.billingCycle === billingCycle) {
      return false;
    }
  }
  await convexMutation(internal.credits.upgradePlan, {
    userId, planId, billingCycle,
    ...(refill ? { refill: true } : {}),
    ...period,
  });
  return true;
}

async function onTopupCompleted(internal, session, userId) {
  const packId = session.metadata?.packId;
  const pack = packId ? CREDIT_PACKS[packId] : null;
  if (!userId || !pack) {
    console.error('[Stripe] topup checkout missing userId or unknown pack', session.id, packId);
    return { handled: false, action: 'topup:invalid' };
  }
  // Grant only once payment is captured. Card payments read 'paid' here; delayed
  // methods would arrive unpaid and be granted later (async_payment_succeeded,
  // not yet handled — card is the only enabled method).
  if (session.payment_status !== 'paid') {
    return { handled: false, action: `topup:unpaid:${session.payment_status}` };
  }
  const result = await convexMutation(internal.credits.addCredits, {
    userId, credits: pack.credits, sessionId: session.id, packId,
  });
  if (result?.granted || result?.reason === 'duplicate') {
    console.log(`[Stripe] Top-up ${packId} for ${userId}: ${result.granted ? '+' + pack.credits : 'duplicate'}`);
    return { handled: true, action: `topup:${packId}:${result.granted ? '+' + pack.credits : 'duplicate'}` };
  }
  // no-user / non-positive — leave unrecorded so Stripe retries (addCredits is
  // idempotent by session id, so a retry can't double-grant).
  console.error('[Stripe] topup grant not applied', { sessionId: session.id, reason: result?.reason });
  return { handled: false, action: `topup:failed:${result?.reason}` };
}

async function onCheckoutCompleted(api, session, event) {
  const internal = await getInternal();
  const userId = session.client_reference_id || session.metadata?.userId;

  // One-time credit top-up (mode=payment) — additive grant, no plan.
  if (session.mode === 'payment' || session.metadata?.type === 'topup') {
    return onTopupCompleted(internal, session, userId);
  }

  const planId = session.metadata?.planId;

  if (!userId || !planId) {
    console.error('[Stripe] checkout.session.completed missing userId or planId', session.id);
    return { handled: false, action: 'checkout:missing-metadata' };
  }

  if (!isPaidCheckoutSession(session.payment_status)) {
    return { handled: true, action: `checkout:unpaid:${session.payment_status || 'unknown'}` };
  }

  if (typeof session.subscription !== 'string' || typeof session.customer !== 'string' || !session.id) {
    return { handled: false, action: 'checkout:missing-stripe-identity' };
  }

  const billingCycle = normalizeCycle(session.metadata?.billingCycle) || 'monthly';

  // Linkage, ordering watermark, entitlement and the subscription receipt
  // commit together. A partial webhook retry cannot mistake linkage for a
  // fulfilled purchase, and a lost response cannot grant a second refill.
  const result = await convexMutation(internal.credits.upgradePlan, {
    userId, planId, billingCycle,
    checkout: {
      sessionId: session.id,
      subscriptionId: session.subscription,
      customerId: session.customer,
      ...(event?.created ? { eventCreated: event.created } : {}),
    },
  });
  const provisioned = result?.checkoutProvisioned !== false;

  console.log(`[Stripe] Provisioned plan "${planId}" (${billingCycle}) for user ${userId}`);
  return { handled: true, action: `checkout:${planId}:${billingCycle}:${provisioned ? 'provisioned' : 'unchanged'}` };
}

// A refunded charge: reverse the credits it granted. We map charge →
// checkout session via the payment_intent (no extra data stored at grant
// time), then reverse the matching top-up. Partial refunds and subscription
// charges are flagged for manual review rather than guessed at.
async function onChargeRefunded(api, charge) {
  const internal = await getInternal();
  if (charge.amount_refunded < charge.amount) {
    console.warn('[Stripe] partial refund — not auto-reversing credits', { charge: charge.id });
    return { handled: true, action: 'refund:partial:manual-review' };
  }
  const stripe = await getStripe();
  const paymentIntent = typeof charge.payment_intent === 'string'
    ? charge.payment_intent
    : charge.payment_intent?.id;
  if (!paymentIntent) return { handled: true, action: 'refund:no-payment-intent' };

  const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntent, limit: 1 });
  const session = sessions.data[0];
  if (!session) {
    // No checkout session — e.g. a subscription invoice charge. Subscription
    // cancellations downgrade via customer.subscription.deleted; nothing here.
    return { handled: true, action: 'refund:no-session' };
  }

  if (session.mode === 'payment' || session.metadata?.type === 'topup') {
    const res = await convexMutation(internal.credits.revokeTopupBySession, { sessionId: session.id });
    return { handled: true, action: `refund:topup:${res?.revoked ? 'reversed' : res?.reason}` };
  }

  // Plan checkout refund — mark past_due; the subscription lifecycle events
  // drive the actual downgrade.
  const userId = session.client_reference_id || session.metadata?.userId;
  if (userId) await convexMutation(internal.credits.setBillingStatus, { userId, billingStatus: 'past_due' });
  return { handled: true, action: 'refund:plan:flagged' };
}

// A chargeback was opened: suspend billing for the account (fail-safe) and
// alert. Resolve the user via the disputed payment_intent's checkout session,
// falling back to the charge's Stripe customer.
async function onDisputeCreated(api, dispute) {
  const internal = await getInternal();
  const stripe = await getStripe();
  let userId;
  let session;

  if (dispute.payment_intent) {
    const sessions = await stripe.checkout.sessions.list({ payment_intent: dispute.payment_intent, limit: 1 });
    session = sessions.data[0];
    userId = session?.client_reference_id || session?.metadata?.userId;
  }
  if (!userId && dispute.charge) {
    const charge = await stripe.charges.retrieve(dispute.charge);
    if (charge.customer) {
      const u = await convexQuery(internal.users.getByStripeCustomerId, { stripeCustomerId: charge.customer });
      userId = u?.externalId;
    }
  }
  if (!userId) return { handled: false, action: 'dispute:unknown-user' };

  await convexMutation(internal.credits.setBillingStatus, { userId, billingStatus: 'paused' });
  // A disputed top-up: the money is being pulled back, so are its credits.
  // Same reversal as a refund (idempotent per checkout session).
  let revoked = '';
  if (session && (session.mode === 'payment' || session.metadata?.type === 'topup')) {
    const res = await convexMutation(internal.credits.revokeTopupBySession, { sessionId: session.id });
    revoked = res?.revoked ? ':topup-revoked' : `:topup-${res?.reason ?? 'unrevoked'}`;
  }
  console.warn(`[Stripe] DISPUTE opened — suspended billing for ${userId}`, { dispute: dispute.id, revoked });
  return { handled: true, action: `dispute:paused:${userId}${revoked}` };
}

// Stripe delivers subscription lifecycle events in no particular order. A
// delayed `updated` that Stripe emitted before the current state would
// downgrade the plan — and upgradePlan refills quota, granting a free month.
// Ordering is enforced per user on event.created in one Convex transaction
// (users.claimSubscriptionEvent). Stale events are reported handled so
// Stripe does not retry them.
async function isStaleSubscriptionEvent(internal, user, event, label) {
  if (!event?.created) return false;
  const claim = await convexMutation(internal.users.claimSubscriptionEvent, {
    externalId: user.externalId,
    eventCreated: event.created,
  });
  if (claim?.stale) {
    console.warn(`[Stripe] ${label} ignored: older than last applied`, {
      eventId: event.id,
      eventCreated: event.created,
      lastApplied: claim.lastApplied,
      userId: user.externalId,
    });
    return true;
  }
  return false;
}

async function onSubscriptionUpdated(api, subscription, event) {
  const internal = await getInternal();
  const priceId = subscription.items?.data?.[0]?.price?.id;
  const planId = priceToPlan(priceId);
  if (!planId) return { handled: false, action: 'subscription.updated:unknown-price' };

  // Find user by Stripe customer ID
  const user = await convexQuery(internal.users.getByStripeCustomerId, {
    stripeCustomerId: subscription.customer,
  });
  if (!user) return { handled: false, action: 'subscription.updated:unknown-customer' };
  if (await isStaleSubscriptionEvent(internal, user, event, 'subscription.updated')) {
    return { handled: true, action: 'subscription.updated:stale' };
  }

  const billingCycle =
    normalizeCycle(subscription.metadata?.billingCycle) ||
    cycleFromPriceId(priceId) ||
    'monthly';

  if (!canProvisionSubscription(subscription.status)) {
    if (['past_due', 'unpaid'].includes(subscription.status)) {
      await convexMutation(internal.credits.setBillingStatus, {
        userId: user.externalId,
        billingStatus: 'past_due',
      });
    } else if (subscription.status === 'paused') {
      await convexMutation(internal.credits.setBillingStatus, {
        userId: user.externalId,
        billingStatus: 'paused',
      });
    }
    return { handled: true, action: `subscription.updated:${subscription.status}:no-provision` };
  }

  const changed = await provisionPlanIfChanged(
    api,
    internal,
    user.externalId,
    planId,
    billingCycle,
    { period: stripePeriodMs(subscription) },
  );
  await convexMutation(internal.credits.setBillingStatus, {
    userId: user.externalId,
    billingStatus: 'active',
  });

  console.log(`[Stripe] Subscription updated → plan "${planId}" (${billingCycle}) for ${user.externalId}`);
  return {
    handled: true,
    action: `subscription.updated:${planId}:${billingCycle}:${changed ? 'changed' : 'unchanged'}`,
  };
}

async function onSubscriptionDeleted(api, subscription, event) {
  const internal = await getInternal();
  const user = await convexQuery(internal.users.getByStripeCustomerId, {
    stripeCustomerId: subscription.customer,
  });
  if (!user) return { handled: false, action: 'subscription.deleted:unknown-customer' };
  if (await isStaleSubscriptionEvent(internal, user, event, 'subscription.deleted')) {
    return { handled: true, action: 'subscription.deleted:stale' };
  }
  // The user re-subscribed and the OLD subscription's cancellation arrives
  // afterwards: that subscription is not the one carrying their plan.
  if (user.stripeSubscriptionId && subscription.id && subscription.id !== user.stripeSubscriptionId) {
    console.log(`[Stripe] Ignoring cancellation of superseded subscription ${subscription.id} for ${user.externalId}`);
    return { handled: true, action: 'subscription.deleted:superseded' };
  }

  // Downgrade to free plan. Reset billingCycle so a future upgrade starts
  // from a clean slate rather than inheriting the previous paid cycle.
  await convexMutation(internal.credits.upgradePlan, {
    userId: user.externalId,
    planId: 'free',
    billingCycle: 'monthly',
    refill: true,
  });

  // Clear subscription link
  await convexMutation(internal.users.patchByExternalId, {
    externalId: user.externalId,
    patch: { stripeSubscriptionId: undefined },
  });

  console.log(`[Stripe] Subscription cancelled → free for ${user.externalId}`);
  return { handled: true, action: 'subscription.deleted:downgraded' };
}

async function onPaymentFailed(api, invoice) {
  const internal = await getInternal();
  const user = await convexQuery(internal.users.getByStripeCustomerId, {
    stripeCustomerId: invoice.customer,
  });
  if (!user) return { handled: false, action: 'payment_failed:unknown-customer' };

  // Mark account as past_due so the UI can show a warning banner
  // and checkBuildAllowed can block new builds during grace period.
  // Stripe retries automatically; subscription.deleted fires after
  // all retries are exhausted.
  await convexMutation(internal.credits.setBillingStatus, {
    userId: user.externalId,
    billingStatus: 'past_due',
  });

  console.warn(`[Stripe] Payment failed → past_due for ${user.externalId}, invoice ${invoice.id}`);
  return { handled: true, action: 'payment_failed:past_due' };
}

async function onPaymentActionRequired(api, invoice) {
  const internal = await getInternal();
  const user = await convexQuery(internal.users.getByStripeCustomerId, {
    stripeCustomerId: invoice.customer,
  });
  if (!user) return { handled: false, action: 'payment_action_required:unknown-customer' };

  await convexMutation(internal.credits.setBillingStatus, {
    userId: user.externalId,
    billingStatus: 'past_due',
  });

  console.warn(`[Stripe] Payment action required for ${user.externalId}, invoice ${invoice.id}`);
  return { handled: true, action: 'payment_action_required:past_due' };
}

async function onPaymentSucceeded(api, invoice) {
  const internal = await getInternal();
  if (!isSubscriptionInvoice(invoice)) {
    return { handled: true, action: 'payment_succeeded:non-subscription' };
  }
  const user = await convexQuery(internal.users.getByStripeCustomerId, {
    stripeCustomerId: invoice.customer,
  });
  if (!user) return { handled: false, action: 'payment_succeeded:unknown-customer' };

  // Clear any dunning state — payment recovered
  await convexMutation(internal.credits.setBillingStatus, {
    userId: user.externalId,
    billingStatus: 'active',
  });

  // Only a scheduled renewal refills quotas. Initial invoices and prorations
  // are handled by the checkout/subscription plan-change path.
  // It carries Stripe's new period so the stored periodEnd tracks the real
  // renewal date rather than a local 30-day guess.
  if (shouldResetQuotaForInvoice(invoice)) {
    await convexMutation(internal.credits.resetPeriod, {
      userId: user.externalId,
      ...stripePeriodMs(invoice),
    });
  }

  console.log(`[Stripe] Payment succeeded → active for ${user.externalId}`);
  return { handled: true, action: 'payment_succeeded:active' };
}

async function onSubscriptionPaused(api, subscription, event) {
  const internal = await getInternal();
  const user = await convexQuery(internal.users.getByStripeCustomerId, {
    stripeCustomerId: subscription.customer,
  });
  if (!user) return { handled: false, action: 'subscription.paused:unknown-customer' };
  if (await isStaleSubscriptionEvent(internal, user, event, 'subscription.paused')) {
    return { handled: true, action: 'subscription.paused:stale' };
  }

  await convexMutation(internal.credits.setBillingStatus, {
    userId: user.externalId,
    billingStatus: 'paused',
  });

  console.log(`[Stripe] Subscription paused for ${user.externalId}`);
  return { handled: true, action: 'subscription.paused' };
}

/**
 * Create a Stripe Subscription with payment_behavior: 'default_incomplete',
 * returning the PaymentIntent client_secret so the client can confirm
 * payment in-page via the Payment Element (no redirect to Stripe Checkout).
 *
 * Returns: { subscriptionId, clientSecret, customerId, priceId, amountDue }
 */
export async function createSubscriptionIntent(userId, email, planId, billingCycle = 'monthly') {
  const stripe = await getStripe();
  const cycle = billingCycle === 'annual' ? 'annual' : 'monthly';
  const planCycles = PLAN_PRICE_MAP[planId];
  if (!planCycles) throw new Error(`No Stripe price mapped for plan: ${planId}`);
  const priceId = planCycles[cycle]?.();
  if (!priceId) throw new Error(`STRIPE_PRICE_${planId.toUpperCase()}_${cycle.toUpperCase()} env var not set`);

  // Reuse existing Stripe customer if we have one
  const internal = await getInternal();
  let stripeCustomerId = null;
  if (internal && userId) {
    const user = await convexQuery(internal.users.getByExternalIdInternal, { externalId: userId });
    stripeCustomerId = user?.stripeCustomerId ?? null;
  }
  if (!stripeCustomerId) {
    const customer = await stripe.customers.create({
      email: email || undefined,
      metadata: { userId: userId || '' },
    });
    stripeCustomerId = customer.id;
    // Persist the customer id so repeat checkouts reuse it
    if (internal && userId) {
      await convexMutation(internal.users.patchByExternalId, {
        externalId: userId,
        patch: { stripeCustomerId },
      });
    }
  }

  const subscription = await stripe.subscriptions.create({
    customer: stripeCustomerId,
    items: [{ price: priceId }],
    payment_behavior: 'default_incomplete',
    payment_settings: { save_default_payment_method: 'on_subscription' },
    // Stripe API ≥ 2024-09-30 returns the client secret on
    // invoice.confirmation_secret rather than latest_invoice.payment_intent.
    // Expand both so we work against old and new API versions.
    expand: ['latest_invoice.confirmation_secret', 'latest_invoice.payment_intent'],
    metadata: { userId: userId || '', planId, billingCycle: cycle },
  });

  const invoice = subscription.latest_invoice;
  const clientSecret =
    invoice?.confirmation_secret?.client_secret ||
    invoice?.payment_intent?.client_secret ||
    null;
  if (!clientSecret) {
    throw new Error('Stripe did not return a PaymentIntent client_secret');
  }

  return {
    subscriptionId: subscription.id,
    clientSecret,
    customerId: stripeCustomerId,
    priceId,
    amountDue: invoice?.amount_due ?? null,
    currency: invoice?.currency ?? 'usd',
  };
}
