#!/usr/bin/env node
/**
 * Live e2e proof for the Convex auth bridge (bd code-8uls / code-aqwm).
 *
 * Companion to admin-auth-smoke.sh, which proves operator endpoints reject the
 * admin key. This one proves the *user* half against a running deployment:
 * identity comes from the verified JWT subject, not from a client-supplied
 * argument.
 *
 * Three assertions per owner-scoped function:
 *   1. anonymous            -> rejected (this is the exploit from code-aqwm,
 *                              which used to return full billing + PII)
 *   2. authenticated as A   -> allowed, scoped to A
 *   3. authed as A naming B -> rejected (the spoof the whole bridge exists for)
 *
 * Usage:  node scripts/convex-auth-e2e.mjs
 * Reads NEXT_PUBLIC_CONVEX_URL + CONVEX_AUTH_* from .env.local. Read-only: it
 * calls queries only and writes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSign, createPrivateKey } from 'node:crypto';
import { ConvexHttpClient } from 'convex/browser';

const here = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(here, '..', '.env.local');

const env = {};
for (const line of fs.readFileSync(envPath, 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
}

const CONVEX_URL = env.NEXT_PUBLIC_CONVEX_URL;
if (!CONVEX_URL) throw new Error('NEXT_PUBLIC_CONVEX_URL missing from .env.local');

/** Mint a token the same way lib/convexAuthToken.ts does. */
function mintToken(subject) {
  const raw = env.CONVEX_AUTH_JWT_PRIVATE_KEY;
  if (!raw) throw new Error('CONVEX_AUTH_JWT_PRIVATE_KEY missing from .env.local');
  const key = createPrivateKey(raw.includes('\\n') ? raw.replace(/\\n/g, '\n') : raw);
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  if (env.CONVEX_AUTH_JWT_KID) header.kid = env.CONVEX_AUTH_JWT_KID;
  const payload = {
    iss: env.CONVEX_AUTH_ISSUER || 'https://codebase.design',
    aud: env.CONVEX_AUTH_AUDIENCE || 'convex',
    sub: subject,
    iat: now,
    exp: now + 3600,
  };
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const input = `${b64(header)}.${b64(payload)}`;
  const sig = createSign('RSA-SHA256').update(input).sign(key);
  return `${input}.${sig.toString('base64url')}`;
}

function client(token) {
  const c = new ConvexHttpClient(CONVEX_URL);
  if (token) c.setAuth(token);
  return c;
}

let pass = 0;
let fail = 0;
function record(ok, label, detail) {
  if (ok) {
    pass += 1;
    console.log(`  PASS  ${label}`);
  } else {
    fail += 1;
    console.log(`  FAIL  ${label}\n        ${detail}`);
  }
}

/** Assert a call is refused (unauthenticated or ownership violation). */
async function expectRejected(label, fn) {
  try {
    const result = await fn();
    record(false, label, `resolved instead of throwing: ${JSON.stringify(result).slice(0, 160)}`);
  } catch (err) {
    const msg = String(err?.message ?? err);
    const refused = /nauthenticated|ownership|does not match|not found|Unauthorized/i.test(msg);
    record(refused, label, `threw, but not an auth refusal: ${msg.slice(0, 160)}`);
  }
}

async function expectAllowed(label, fn) {
  try {
    await fn();
    record(true, label);
  } catch (err) {
    record(false, label, String(err?.message ?? err).slice(0, 160));
  }
}

const SUBJECT_A = process.env.E2E_SUBJECT_A || 'admin@aipowergrid.io';
const SUBJECT_B = process.env.E2E_SUBJECT_B || 'not-a-real-user@example.invalid';

console.log(`Convex auth bridge e2e -> ${CONVEX_URL}`);
console.log(`  caller A = ${SUBJECT_A}`);

const anon = client(null);
const asA = client(mintToken(SUBJECT_A));

console.log('\n[1] anonymous callers get nothing (the code-aqwm exploit)');
// accountSettings.get deliberately does NOT throw: shared layouts call it for
// logged-out users and a throw would break the page. It fails soft by ignoring
// the externalId arg entirely, so the property to prove is that the argument
// cannot influence the answer -- not that the call raises.
await expectAllowed('accountSettings.get  ignores the externalId arg', async () => {
  const strip = (o) => JSON.parse(JSON.stringify(o), (k, v) => (k === 'createdAt' ? 0 : v));
  const mine = await anon.query('accountSettings:get', { externalId: SUBJECT_A });
  const theirs = await anon.query('accountSettings:get', { externalId: SUBJECT_B });
  if (JSON.stringify(strip(mine)) !== JSON.stringify(strip(theirs))) {
    throw new Error('response varied with the supplied externalId — arg is being trusted');
  }
  if (mine.user.externalId || mine.user.email || mine.user.name) {
    throw new Error(`leaked a real user block to an anonymous caller: ${JSON.stringify(mine.user)}`);
  }
});
await expectRejected('favorites.list', () => anon.query('favorites:list', { userId: SUBJECT_A }));
await expectRejected('rateLimits.usageSummary', () =>
  anon.query('rateLimits:usageSummary', { userId: SUBJECT_A }),
);

console.log('\n[2] an authenticated caller is admitted (identity from the token)');
// No externalId arg at all: the only way this can return A's row is by reading
// the verified token subject. This is the B0 bridge working end to end.
await expectAllowed('accountSettings.get as A resolves A from the token alone', async () => {
  const mine = await asA.query('accountSettings:get', {});
  const identity = mine.user.externalId || mine.user.email;
  if (identity !== SUBJECT_A) {
    throw new Error(`expected the token subject ${SUBJECT_A}, got ${JSON.stringify(mine.user)}`);
  }
});

console.log('\n[3] an authenticated caller cannot name someone else');
await expectRejected('favorites.list  as A naming B', () =>
  asA.query('favorites:list', { userId: SUBJECT_B }),
);
await expectRejected('rateLimits.usageSummary as A naming B', () =>
  asA.query('rateLimits:usageSummary', { userId: SUBJECT_B }),
);

console.log(`\n${fail === 0 ? 'OK' : 'FAILED'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
