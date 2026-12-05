/**
 * Billing REST API — Q-9 Stripe billing rails
 *
 * Endpoints:
 *   POST /billing/checkout    — create Stripe Checkout session
 *   POST /billing/portal      — create Stripe Customer Portal session
 *   POST /billing/webhook     — Stripe webhook receiver (raw body)
 */
import { Router } from 'express';
import express from 'express';
import { randomUUID } from 'crypto';
import {
  createCheckoutSession,
  createPortalSession,
  constructWebhookEvent,
  handleWebhookEvent,
  createTopupCheckout,
  listCreditPacks,
} from '../services/stripeService.js';
import { convexQuery } from '../lib/convexClient.js';
import { captureError } from '../lib/sentry.js';
import { sendOpsAlert } from '../services/discordAlerts.js';
import { rateLimit } from '../middleware/rateLimit.js';
import { requireAuthOrSession, requireScope } from './oauth.js';
import { validateCheckoutRequest } from '../services/billingPlans.js';

const router = Router();

// ─── Checkout ───────────────────────────────────────────────────────

/**
 * POST /billing/checkout  { planId, email, billingCycle }
 * Returns { url } for client-side redirect to Stripe Checkout.
 *
 * Identity comes from the verified bearer JWT (req.auth.sub). Earlier
 * versions trusted body.userId via verifyBillingCaller; that helper
 * fell through to body input because no Express session middleware is
 * actually mounted, letting any caller open another user's portal.
 */
router.post('/billing/checkout', requireAuthOrSession, requireScope('credits'), rateLimit({ family: 'billing.checkout' }), async (req, res) => {
  const userId = req.auth.sub;
  const { email } = req.body || {};
  const checkout = validateCheckoutRequest(req.body || {});
  if (checkout.error) return res.status(400).json({ error: checkout.error });
  const { planId, billingCycle } = checkout;

  try {
    const { url } = await createCheckoutSession(userId, email, planId, billingCycle);
    res.json({ url });
  } catch (err) {
    if (err?.code === 'active_subscription_exists') {
      return res.status(409).json({
        error: 'active_subscription_exists',
        message: 'You already have a subscription. Manage or change it from Settings.',
      });
    }
    console.error('[Billing] Checkout error:', err.message);
    res.status(500).json({ error: 'Failed to create checkout session' });
  }
});

// ─── One-time credit top-up packs ───────────────────────────────────

/**
 * GET /billing/packs — the credit packs available for purchase.
 * Public: returns only { id, credits, label } (no Stripe price ids). Empty
 * until the operator configures STRIPE_PRICE_TOPUP_* prices.
 */
router.get('/billing/packs', (_req, res) => {
  res.json({ packs: listCreditPacks() });
});

/**
 * POST /billing/topup  { packId, email }
 * Starts a one-time Checkout for a credit pack. Identity is the verified
 * browser session (Bearer JWT or wallet/NextAuth cookie); the credit amount is
 * resolved server-side from the pack, never the client.
 */
router.post('/billing/topup', requireAuthOrSession, requireScope('credits'), rateLimit({ family: 'billing.checkout' }), async (req, res) => {
  const userId = req.auth.sub;
  const { packId, email } = req.body || {};
  if (!packId) return res.status(400).json({ error: 'packId is required' });

  try {
    const { url } = await createTopupCheckout(userId, email, packId);
    res.json({ url });
  } catch (err) {
    console.error('[Billing] Top-up error:', err.message);
    // Unknown/unconfigured pack is a client/config error, not a server fault.
    const status = /Unknown or unconfigured/.test(err.message) ? 400 : 500;
    res.status(status).json({ error: status === 400 ? 'Unknown or unavailable credit pack' : 'Failed to create top-up session' });
  }
});

// ─── Customer Portal ────────────────────────────────────────────────

/**
 * POST /billing/portal
 * Returns { url } for client-side redirect to Stripe Billing Portal.
 */
router.post('/billing/portal', requireAuthOrSession, requireScope('credits'), rateLimit({ family: 'billing.portal' }), async (req, res) => {
  const userId = req.auth.sub;
  if (!userId) {
    return res.status(400).json({ error: 'userId is required' });
  }

  try {
    const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/')).catch(() => null);
    if (!mod) {
      return res.status(503).json({ error: 'Billing system unavailable' });
    }
    const user = await convexQuery(mod.internal.users.getByExternalIdInternal, { externalId: userId });
    if (!user?.stripeCustomerId) {
      return res.status(400).json({ error: 'No billing account found. Subscribe to a paid plan first.' });
    }

    const { url } = await createPortalSession(user.stripeCustomerId);
    res.json({ url });
  } catch (err) {
    console.error('[Billing] Portal error:', err.message);
    res.status(500).json({ error: 'Failed to create portal session' });
  }
});

// ─── Webhook ────────────────────────────────────────────────────────

/**
 * POST /billing/webhook
 * Stripe sends raw body + Stripe-Signature header. Must be registered
 * BEFORE body-parsing middleware (express.json) so we get the raw buffer.
 */
router.post(
  '/billing/webhook',
  express.raw({ type: 'application/json' }),
  async (req, res) => {
    const signature = req.headers['stripe-signature'];
    if (!signature) {
      return res.status(400).json({ error: 'Missing Stripe-Signature header' });
    }

    let event;
    try {
      event = await constructWebhookEvent(req.body, signature);
    } catch (err) {
      console.error('[Billing] Webhook signature verification failed:', err.message);
      return res.status(400).json({ error: 'Invalid signature' });
    }

    try {
      const result = await handleWebhookEvent(event);
      console.log(`[Billing] Webhook ${event.type}: ${result.action}`);
      res.json({ received: true, ...result });
    } catch (err) {
      // Keep the response body opaque; the err.message frequently includes
      // Stripe / Convex internals that should not be relayed to the caller.
      // Returning 500 lets Stripe retry transient Convex/handler failures.
      const correlationId = randomUUID();
      console.error(`[Billing] Webhook handler error for ${event.type}`, { correlationId, message: err.message, stack: err.stack });
      // A failed money event used to be a console line and nothing else
      // (launch T1.6). Stripe retries, but a persistent failure means a paid
      // customer without their plan — page on it.
      captureError(err, { surface: 'stripe_webhook', event_type: event.type, event_id: event.id, correlation_id: correlationId });
      void sendOpsAlert({
        code: 'stripe-webhook-failed',
        severity: 'critical',
        title: `Stripe webhook ${event.type} failed`,
        message: 'Stripe will retry. If this persists, a paying customer may be unprovisioned.',
        playbook: 'Search logs for the correlation id; check Convex health; re-run the event from the Stripe dashboard once fixed.',
        fields: [
          { name: 'Event', value: `\`${event.id}\``, inline: true },
          { name: 'Correlation', value: `\`${correlationId}\``, inline: true },
        ],
      }).catch(() => {});
      res.status(500).json({ received: false, error: 'handler_failed', correlationId });
    }
  },
);

export default router;
