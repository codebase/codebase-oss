// QA_TOKEN parses as a comma-separated list so multiple testers can each
// carry a distinct token. The last hyphen-separated segment of a token is
// treated as the tester's identifier for cost attribution — e.g.
// QA_DOIF-1337-Gira-JoJo → "jojo".
import { isProd } from './env.js';

export function parseQaTokenList(envValue) {
  return (envValue || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

export function isValidQaToken(token, envValue) {
  if (!token) return false;
  // Defense-in-depth: even if QA_TOKEN is set in production env (deploy mistake,
  // leaked .env, leftover from a hotfix), refuse the bypass. QA tokens are
  // staging-only by policy; static, signature-less tokens must never authorise
  // anything in prod.
  if (isProd) return false;
  return parseQaTokenList(envValue).includes(token);
}

export function extractQaUserId(token) {
  if (!token) return null;
  const parts = token.split('-');
  if (parts.length < 2) return null;
  return parts[parts.length - 1].toLowerCase();
}

// The frontend middleware persists a validated ?token= as this httpOnly
// cookie, so the WS upgrade (same origin) can carry the QA session without
// the token being echoed back into page URLs.
export const QA_TOKEN_COOKIE = 'codebase-qa-token';

export function readQaTokenCookie(req) {
  const cookieHeader = req?.headers?.cookie || '';
  const match = cookieHeader.split(';').map((s) => s.trim()).find((s) => s.startsWith(`${QA_TOKEN_COOKIE}=`));
  if (!match) return null;
  try {
    return decodeURIComponent(match.slice(QA_TOKEN_COOKIE.length + 1)) || null;
  } catch {
    return null;
  }
}
