/**
 * Public waitlist capture.
 *
 * POST /waitlist {email, source?} — rate-limited, validated, stored in the
 * Convex `waitlist` table, confirmation email sent once per address. The
 * response never reveals whether an address was already on the list, so the
 * endpoint can't be used for membership enumeration.
 */
import { Router } from 'express';
import { rateLimit } from '../middleware/rateLimit.js';
import { convexMutation } from '../lib/convexClient.js';
import { sendWaitlistConfirmationOnce } from '../services/mailerService.js';

const router = Router();

// Lazy-load generated Convex API — same pattern as routes/auth.js.
// waitlist.join is an internalMutation (admin key only): this route's rate
// limit is the only throttle on it.
let _internal = null;
async function getInternal() {
  if (!_internal) {
    try { _internal = (await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'))).internal; } catch { /* not generated yet */ }
  }
  return _internal;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

router.post('/waitlist', rateLimit({ family: 'waitlist.join' }), async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const source = typeof req.body?.source === 'string' ? req.body.source.slice(0, 120) : undefined;

  if (!EMAIL_RE.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'valid email required' });
  }

  const internal = await getInternal();
  if (!internal?.waitlist?.join) {
    return res.status(503).json({ error: 'waitlist unavailable' });
  }

  try {
    await convexMutation(internal.waitlist.join, {
      email,
      source,
      referrer: typeof req.headers.referer === 'string' ? req.headers.referer.slice(0, 300) : undefined,
    });
  } catch (err) {
    console.error('[waitlist] join failed', err?.message || err);
    return res.status(503).json({ error: 'waitlist unavailable' });
  }

  // Fire-and-forget: mail failures must not surface to the form, and the
  // mailer dedupes per address so repeat submissions are harmless.
  void sendWaitlistConfirmationOnce({ email });

  return res.json({ ok: true });
});

export default router;
