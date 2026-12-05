/**
 * Terminal build notifications. When a build succeeds or fails and the user
 * opted in (userPreferences.notifyBuildComplete === true), send one email.
 * Best-effort and fully isolated — a notification failure must never affect
 * the build itself.
 */
import { convexQuery } from '../lib/convexClient.js';
import { getRedisClient } from '../lib/redis.js';
import { sendMail, isEmailEnabled } from './mailerService.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('BuildNotifier');

const PUBLIC_BASE_URL = (process.env.PUBLIC_APP_URL || 'https://codebase.design').replace(/\/$/, '');
const BUILD_EMAIL_DEDUPE_SECONDS = 60 * 60 * 24 * 30;

// ── Convex internal api (lazy; same pattern as creditService) ──
let _internal = null;
async function getInternal() {
  if (!_internal) {
    try {
      const mod = await import(['..', '..', 'convex', '_generated', 'api.js'].join('/'));
      _internal = mod.internal;
    } catch { /* not generated yet */ }
  }
  return _internal;
}

function projectUrl(projectId) {
  return projectId ? `${PUBLIC_BASE_URL}/workspace/${projectId}?mode=easy` : `${PUBLIC_BASE_URL}/workspace`;
}

/**
 * Notify a user about one terminal build. The stable session/build identity is
 * required so process retries cannot send duplicate email.
 * @param {{ userId?: string, projectId?: string, appName?: string, sessionId?: string, buildNumber?: number, outcome?: 'success'|'failed' }} args
 */
export async function notifyBuildTerminal({
  userId,
  projectId,
  appName,
  sessionId,
  buildNumber,
  outcome = 'success',
} = {}) {
  if (!userId || userId === 'anonymous') return { skipped: true, reason: 'anonymous' };
  if (!sessionId || !Number.isInteger(buildNumber) || buildNumber < 1) {
    return { skipped: true, reason: 'missing-build-identity' };
  }
  try {
    const internal = await getInternal();
    if (!internal) return { skipped: true, reason: 'convex-unavailable' };

    const targets = await convexQuery(internal.buildNotify.getNotifyTargets, { userId });
    if (!targets || targets.notifyBuildComplete !== true) return { skipped: true, reason: 'not-opted-in' };
    if (!targets.email) return { skipped: true, reason: 'no-email' };
    if (!isEmailEnabled()) return { skipped: true, reason: 'email-disabled' };

    const name = (appName && String(appName).trim()) || 'Your app';
    const url = projectUrl(projectId);
    const failed = outcome === 'failed';
    const title = failed ? `${name} needs attention` : `${name} is ready`;
    const settingsUrl = `${PUBLIC_BASE_URL}/settings/notifications`;
    const dedupeKey = `email:build-terminal:${sessionId}:${buildNumber}`;
    const redis = getRedisClient();
    const claimed = await redis.set(
      dedupeKey,
      String(Date.now()),
      'EX',
      BUILD_EMAIL_DEDUPE_SECONDS,
      'NX',
    );
    if (claimed === null) return { skipped: true, reason: 'already-sent' };
    try {
      const result = await sendMail({
        to: targets.email,
        subject: title,
        text: buildEmailText({ name, url, settingsUrl, failed }),
        html: buildEmailHtml({ name, url, settingsUrl, failed }),
      });
      log.info('Build terminal email sent', { userId, projectId, outcome });
      return { sent: true, outcome, ...result };
    } catch (err) {
      await redis.del(dedupeKey).catch(() => {});
      log.warn('Build terminal email failed', { error: err?.message });
      return { skipped: true, reason: 'send-failed' };
    }
  } catch (err) {
    log.warn('notifyBuildTerminal failed', { error: err?.message });
    return { skipped: true, reason: 'error' };
  }
}

function buildEmailText({ name, url, settingsUrl, failed }) {
  const headline = failed ? `${name} needs attention.` : `${name} is ready.`;
  const detail = failed
    ? 'The build stopped before a working preview was ready. Open the workspace to review the error and retry.'
    : 'Your build finished. Open it to preview, tweak, and ship.';
  return `${headline}\n\n${detail}\n\nOpen it: ${url}\n\nYou're getting this because you asked to be notified when builds finish. Manage notifications: ${settingsUrl}`;
}

function buildEmailHtml({ name, url, settingsUrl, failed }) {
  const safeName = String(name).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  const headline = failed ? `${safeName} needs attention` : `${safeName} is ready`;
  const detail = failed
    ? 'The build stopped before a working preview was ready. Open the workspace to review the error and retry.'
    : 'Your build finished. Open it to preview, tweak, and ship.';
  const cta = failed ? 'Review build' : 'Open your app';
  return `<!doctype html><html><body style="margin:0;background:#0a0a0f;font-family:-apple-system,Segoe UI,Roboto,sans-serif;">
  <div style="max-width:480px;margin:0 auto;padding:40px 24px;color:#e7e9f0;">
    <div style="font-size:22px;font-weight:700;margin-bottom:8px;">${headline}</div>
    <div style="font-size:15px;line-height:1.6;color:#aab;margin-bottom:24px;">${detail}</div>
    <a href="${url}" style="display:inline-block;background:linear-gradient(135deg,#3b82f6,#8b5cf6);color:#fff;text-decoration:none;font-weight:600;padding:12px 24px;border-radius:12px;">${cta}</a>
    <div style="font-size:12px;color:#667;margin-top:32px;line-height:1.6;">You're getting this because you asked to be notified when builds finish. <a href="${settingsUrl}" style="color:#8ab4ff;">Manage notifications</a>.</div>
  </div></body></html>`;
}
