/**
 * Mailer — single email-sending chokepoint for the backend.
 *
 * Drivers (EMAIL_DRIVER):
 *   smtp      → nodemailer over SMTP. Dev default targets the MailHog
 *               sidecar (127.0.0.1:1025), so nothing leaves the machine.
 *   notifuse  → Notifuse transactional API (template-based product email).
 *   disabled  → no-op that logs. Default when EMAIL_ENABLED !== 'true'.
 *
 * Division of labor (council ruling, 2026-06-10): auth-critical email goes
 * through the smtp driver directly; product-lifecycle/marketing email belongs
 * to Notifuse. Real outbound sending stays disabled until the sending domain
 * has SPF/DKIM (beads productionhosting-034).
 */
import { getRedisClient } from '../lib/redis.js';

const WELCOME_DEDUPE_PREFIX = 'email:welcome:';

let _transportPromise = null;
let _transportOverride = null;

export function isEmailEnabled() {
  return process.env.EMAIL_ENABLED === 'true';
}

function getDriver() {
  if (!isEmailEnabled()) return 'disabled';
  return process.env.EMAIL_DRIVER || 'smtp';
}

function getFromAddress() {
  return process.env.EMAIL_FROM || 'Codebase <contact@codebase.design>';
}

/** Test seam: inject a fake nodemailer transport. Pass null to reset. */
export function setTransportForTesting(transport) {
  _transportOverride = transport;
  _transportPromise = null;
}

async function getSmtpTransport() {
  if (_transportOverride) return _transportOverride;
  if (!_transportPromise) {
    _transportPromise = import('nodemailer').then(({ default: nodemailer }) =>
      nodemailer.createTransport({
        host: process.env.SMTP_HOST || '127.0.0.1',
        port: Number(process.env.SMTP_PORT || 1025),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
          : undefined,
      })
    );
  }
  return _transportPromise;
}

async function sendViaSmtp({ to, subject, html, text }) {
  const transport = await getSmtpTransport();
  const info = await transport.sendMail({
    from: getFromAddress(),
    to,
    subject,
    text,
    html,
  });
  return { driver: 'smtp', messageId: info.messageId };
}

async function sendViaNotifuse({ to, templateId, data }) {
  const endpoint = process.env.NOTIFUSE_API_URL;
  const apiKey = process.env.NOTIFUSE_API_KEY;
  const workspaceId = process.env.NOTIFUSE_WORKSPACE_ID;
  if (!endpoint || !apiKey || !workspaceId) {
    throw new Error('notifuse driver requires NOTIFUSE_API_URL, NOTIFUSE_API_KEY, NOTIFUSE_WORKSPACE_ID');
  }
  const res = await fetch(`${endpoint.replace(/\/+$/, '')}/api/transactional.send`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      workspace_id: workspaceId,
      notification: {
        id: templateId,
        channels: ['email'],
        contact: { email: to },
        data: data || {},
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`notifuse send failed: ${res.status} ${await res.text().catch(() => '')}`);
  }
  return { driver: 'notifuse', messageId: templateId };
}

/**
 * Send one email through the configured driver.
 * smtp wants {to, subject, html, text}; notifuse wants {to, templateId, data}.
 * Returns {driver, messageId} or {driver:'disabled', skipped:true}.
 */
export async function sendMail(message) {
  const driver = getDriver();
  if (driver === 'disabled') {
    console.log(`[mailer] disabled — skipped "${message.subject || message.templateId}" to ${message.to}`);
    return { driver: 'disabled', skipped: true };
  }
  if (driver === 'notifuse') return sendViaNotifuse(message);
  return sendViaSmtp(message);
}

function isDeliverableEmail(email) {
  if (!email || !email.includes('@')) return false;
  // Wallet sign-ins get a synthetic placeholder address, not a mailbox.
  if (email.endsWith('@wallet.codebase')) return false;
  return true;
}

function welcomeTemplate({ name }) {
  const firstName = (name || '').trim().split(/\s+/)[0] || 'there';
  const appUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://codebase.design';
  const subject = 'Welcome to Codebase — your first build is one description away';
  const text = [
    `Hi ${firstName},`,
    '',
    'Welcome to Codebase. Describe an app, watch the AI build it live, then download the source — it is yours.',
    '',
    `Start your first build: ${appUrl}/workspace`,
    `Browse starter templates: ${appUrl}/templates`,
    `Get the desktop and browser clients: ${appUrl}/downloads`,
    '',
    `Compare monthly and annual plans: ${appUrl}/pricing`,
    '',
    '— The Codebase team',
  ].join('\n');
  const html = `
  <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;color:#0f172a;">
    <h1 style="font-size:22px;margin:0 0 16px;">Welcome to Codebase, ${firstName}</h1>
    <p style="line-height:1.6;margin:0 0 16px;">
      Describe an app, watch the AI build it live, then download the source —
      it is yours. Portable source, no lock-in, no training on your code.
    </p>
    <p style="margin:0 0 24px;">
      <a href="${appUrl}/workspace" style="background:#2563eb;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none;font-weight:600;">Start your first build</a>
    </p>
    <p style="line-height:1.8;margin:0 0 16px;">
      <a href="${appUrl}/templates" style="color:#2563eb;">Browse starter templates</a><br/>
      <a href="${appUrl}/downloads" style="color:#2563eb;">Get the desktop and browser clients</a><br/>
      <a href="${appUrl}/pricing" style="color:#2563eb;">Compare monthly and annual plans</a>
    </p>
    <p style="color:#64748b;font-size:13px;margin:24px 0 0;">— The Codebase team</p>
  </div>`;
  return { subject, text, html };
}

function waitlistTemplate() {
  const appUrl = process.env.NEXT_PUBLIC_BASE_URL || 'https://codebase.design';
  const subject = "You're on the Codebase waitlist";
  const text = [
    "You're on the list.",
    '',
    'Codebase is the AI app builder where you own the code: describe an app, watch the AI build it live, then download the source.',
    '',
    'Waitlist members are invited first when each new access wave opens.',
    '',
    `While you wait: see what people are building at ${appUrl}/gallery`,
    `and what shipped recently at ${appUrl}/changelog`,
    '',
    '— The Codebase team',
  ].join('\n');
  const html = `
  <div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:32px 24px;color:#0f172a;">
    <h1 style="font-size:22px;margin:0 0 16px;">You're on the list</h1>
    <p style="line-height:1.6;margin:0 0 16px;">
      Codebase is the AI app builder where you own the code: describe an app,
      watch the AI build it live, then download the source.
    </p>
    <p style="line-height:1.6;margin:0 0 16px;">
      Waitlist members are invited first when each new access wave opens.
    </p>
    <p style="line-height:1.8;margin:0 0 16px;">
      <a href="${appUrl}/gallery" style="color:#2563eb;">See what people are building</a><br/>
      <a href="${appUrl}/changelog" style="color:#2563eb;">What shipped recently</a>
    </p>
    <p style="color:#64748b;font-size:13px;margin:24px 0 0;">— The Codebase team</p>
  </div>`;
  return { subject, text, html };
}

/**
 * Send the waitlist confirmation exactly once per address (Redis SETNX),
 * with the same fail-open semantics as the welcome email.
 */
export async function sendWaitlistConfirmationOnce({ email }) {
  try {
    if (!isDeliverableEmail(email)) return { skipped: true, reason: 'no-deliverable-email' };
    if (!isEmailEnabled()) return { skipped: true, reason: 'email-disabled' };

    const redis = getRedisClient();
    const key = `email:waitlist:${email.trim().toLowerCase()}`;
    const claimed = await redis.set(key, String(Date.now()), 'NX');
    if (claimed === null) return { skipped: true, reason: 'already-sent' };

    try {
      const { subject, text, html } = waitlistTemplate();
      const result = await sendMail({ to: email, subject, text, html });
      return { sent: true, ...result };
    } catch (err) {
      await redis.del(key).catch(() => {});
      throw err;
    }
  } catch (err) {
    console.error('[mailer] waitlist confirmation failed', err?.message || err);
    return { skipped: true, reason: 'error' };
  }
}

/**
 * Send the founder welcome email exactly once per user.
 * Dedupes via Redis SETNX on the user's externalId, so every sign-in path
 * can call this without re-sending. Never throws — a mail failure must not
 * break sign-in.
 */
export async function sendWelcomeEmailOnce({ externalId, email, name }) {
  try {
    if (!externalId || !isDeliverableEmail(email)) return { skipped: true, reason: 'no-deliverable-email' };
    if (!isEmailEnabled()) return { skipped: true, reason: 'email-disabled' };

    const redis = getRedisClient();
    const key = `${WELCOME_DEDUPE_PREFIX}${externalId.trim().toLowerCase()}`;
    const claimed = await redis.set(key, String(Date.now()), 'NX');
    if (claimed === null) return { skipped: true, reason: 'already-sent' };

    try {
      const { subject, text, html } = welcomeTemplate({ name });
      const result = await sendMail({ to: email, subject, text, html });
      return { sent: true, ...result };
    } catch (err) {
      // Release the claim so a transient SMTP failure retries on next sign-in.
      await redis.del(key).catch(() => {});
      throw err;
    }
  } catch (err) {
    console.error('[mailer] welcome email failed', err?.message || err);
    return { skipped: true, reason: 'error' };
  }
}
