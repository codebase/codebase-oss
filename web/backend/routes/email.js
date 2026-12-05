/**
 * Internal email triggers.
 *
 * POST /email/welcome — fire the one-time founder welcome email for a user.
 * Called server-to-server by the Next.js auth runtime (NextAuth signIn
 * event), never by browsers, so it is guarded by the shared auth secret
 * both runtimes already hold.
 */
import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { sendWelcomeEmailOnce } from '../services/mailerService.js';

const router = Router();

function getInternalSecret() {
  return (
    process.env.INTERNAL_EMAIL_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.AUTH_SECRET ||
    (process.env.NODE_ENV === 'production' ? null : 'codebase-session-secret-change-me')
  );
}

function secretsMatch(provided, expected) {
  if (!provided || !expected) return false;
  const a = Buffer.from(String(provided));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

router.post('/email/welcome', async (req, res) => {
  const expected = getInternalSecret();
  if (!secretsMatch(req.headers['x-internal-auth'], expected)) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  const { externalId, email, name } = req.body || {};
  if (!externalId || typeof externalId !== 'string') {
    return res.status(400).json({ error: 'externalId required' });
  }

  const result = await sendWelcomeEmailOnce({ externalId, email, name });
  return res.json(result);
});

export default router;
