#!/usr/bin/env node
/**
 * End-to-end probe of the x402 rail on Base Sepolia, acting as an agent:
 * unpaid offer → pay → key + credits → keyed request out of credits →
 * pay again on the same key → receiver's USDC balance moved on-chain.
 * Run it against scripts/x402-testnet-harness.mjs (or any testnet server).
 *
 *   X402_PAYER_KEY_FILE=/path/payer.key node scripts/x402-testnet-probe.mjs
 *
 * Environment:
 *   X402_PAYER_KEY_FILE  file holding the payer's 0x private key (TESTNET ONLY;
 *                        read at runtime, never printed)
 *   CODEBASE_BASE_URL    default http://127.0.0.1:4402
 *   BASE_SEPOLIA_RPC     default https://sepolia.base.org
 *   X402_FACILITATOR_URL default https://x402.org/facilitator (for /supported)
 *   X402_OFFER_ONLY=1    stop after validating the offer and balances
 *
 * Exit codes: 0 full flow passed, 1 a check failed, 2 bad setup,
 * 3 payer has too little USDC (prints the faucet to use).
 */
import { readFileSync } from 'node:fs';
import { privateKeyToAccount } from 'viem/accounts';
import { toClientEvmSigner } from '@x402/evm';
import { registerExactEvmScheme } from '@x402/evm/exact/client';
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from '@x402/fetch';
import { decodePaymentRequiredHeader } from '@x402/core/http';

const BASE_SEPOLIA = 'eip155:84532';
const USDC = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
const BASE = (process.env.CODEBASE_BASE_URL || 'http://127.0.0.1:4402').replace(/\/+$/, '');
const RPC = process.env.BASE_SEPOLIA_RPC || 'https://sepolia.base.org';
const FACILITATOR = (process.env.X402_FACILITATOR_URL || 'https://x402.org/facilitator').replace(/\/+$/, '');
const BUILDS = `${BASE}/api/v1/builds`;
const PROMPT = JSON.stringify({ prompt: 'x402 testnet probe: a one-button counter' });
const JSON_HEADERS = { 'content-type': 'application/json' };

const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const usd = (units) => `${(Number(units) / 1e6).toFixed(6)} USDC`;
function fail(msg, code = 1) { console.error(`FAIL ${msg}`); process.exit(code); }
function check(cond, msg) { if (!cond) fail(msg); say(`ok   ${msg}`); }

async function usdcBalance(address) {
  const data = `0x70a08231${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
  const res = await fetch(RPC, {
    method: 'POST', headers: JSON_HEADERS,
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: USDC, data }, 'latest'] }),
  });
  const body = await res.json();
  if (body.error || typeof body.result !== 'string') throw new Error(`balanceOf failed: ${JSON.stringify(body.error ?? body)}`);
  return BigInt(body.result);
}

/** A 402 must carry a decodable PAYMENT-REQUIRED offer for Base Sepolia USDC. */
function readOffer(res, label) {
  const header = res.headers.get('payment-required');
  check(Boolean(header), `${label}: PAYMENT-REQUIRED header present`);
  const required = decodePaymentRequiredHeader(header);
  const accept = required.accepts?.[0];
  check(required.x402Version === 2 && Boolean(accept), `${label}: x402 v2 with an accepts entry`);
  check(accept.scheme === 'exact' && accept.network === BASE_SEPOLIA, `${label}: exact on ${BASE_SEPOLIA}`);
  check(accept.asset?.toLowerCase() === USDC.toLowerCase(), `${label}: asset is Base Sepolia USDC`);
  check(/^0x[0-9a-fA-F]{40}$/.test(accept.payTo ?? '') && BigInt(accept.amount ?? 0) > 0n, `${label}: payTo and a positive amount`);
  check(accept.extra?.paymentFlow === 'upfront' && Boolean(accept.extra?.name && accept.extra?.version), `${label}: upfront flow with an EIP-712 domain`);
  say(`     price ${usd(accept.amount)} network ${accept.network} payTo ${accept.payTo} resource ${required.resource?.url}`);
  return accept;
}

// ── Setup ────────────────────────────────────────────────────────────────
const keyFile = process.env.X402_PAYER_KEY_FILE;
if (!keyFile) fail('X402_PAYER_KEY_FILE is required (a file holding the TESTNET payer key)', 2);
let account;
try {
  account = privateKeyToAccount(readFileSync(keyFile, 'utf8').trim());
} catch (err) {
  fail(`could not load a private key from X402_PAYER_KEY_FILE: ${err.message.split('\n')[0]}`, 2);
}
say(`payer ${account.address} → ${BASE}`);

// ── 1. Unpaid request: the offer ─────────────────────────────────────────
const unpaid = await fetch(BUILDS, { method: 'POST', headers: JSON_HEADERS, body: PROMPT });
check(unpaid.status === 402, `no credentials → 402 (got ${unpaid.status})`);
const unpaidBody = await unpaid.json();
check(unpaidBody.error === 'payment_required' && unpaidBody.offer?.apiKeyIssued === true, 'body offers an account + API key');
const accept = readOffer(unpaid, 'offer');
say(`     body offer ${JSON.stringify(unpaidBody.offer)}`);

const supported = await (await fetch(`${FACILITATOR}/supported`)).json();
const kinds = supported.kinds ?? [];
check(kinds.some((k) => k.x402Version === 2 && k.scheme === accept.scheme && k.network === accept.network),
  `facilitator ${FACILITATOR} settles v2 ${accept.scheme} on ${accept.network}`);

// ── 2. Balances before paying ────────────────────────────────────────────
const price = BigInt(accept.amount);
const needed = price * 2n;
const payerBefore = await usdcBalance(account.address);
const receiverBefore = await usdcBalance(accept.payTo);
say(`     payer ${usd(payerBefore)}, receiver ${usd(receiverBefore)}, two payments need ${usd(needed)}`);
if (payerBefore < needed) {
  console.log(`\nfund ${account.address} at faucet.circle.com (Base Sepolia, USDC) — it holds ${usd(payerBefore)} and the probe needs ${usd(needed)}.`);
  process.exit(3);
}
if (process.env.X402_OFFER_ONLY) { say('offer-only: stopping before payment'); process.exit(0); }

const client = new x402Client();
registerExactEvmScheme(client, { signer: toClientEvmSigner(account) });
const payingFetch = wrapFetchWithPayment(fetch, client);
const settledTx = (res) => {
  const header = res.headers.get('payment-response');
  return header ? decodePaymentResponseHeader(header) : null;
};

// ── 3. Pay: a new wallet account with a key ──────────────────────────────
const paid = await payingFetch(BUILDS, { method: 'POST', headers: JSON_HEADERS, body: PROMPT });
const paidBody = await paid.json().catch(() => ({}));
check(paid.status === 202, `paid request → 202 (got ${paid.status}: ${JSON.stringify(paidBody).slice(0, 300)})`);
const first = paidBody.x402 ?? {};
check(typeof first.apiKey === 'string' && first.creditsGranted > 0, `x402.apiKey issued, ${first.creditsGranted} credits granted`);
check(first.payer === account.address.toLowerCase(), 'receipt names the payer');
const firstTx = settledTx(paid);
check(Boolean(firstTx?.transaction) && firstTx.transaction === first.transaction, `PAYMENT-RESPONSE matches tx ${first.transaction}`);
const apiKey = first.apiKey;
say(`     session ${paidBody.sessionId}, key ${apiKey.slice(0, 12)}…, balance ${first.creditsBalance}`);

// ── 4. Keyed request with no credits left: the top-up challenge ──────────
const keyed = { ...JSON_HEADERS, 'x-api-key': apiKey };
const empty = await fetch(BUILDS, { method: 'POST', headers: keyed, body: PROMPT });
const emptyBody = await empty.json().catch(() => ({}));
check(empty.status === 402 && emptyBody.code === 'insufficient-credits',
  `keyed request out of credits → 402 insufficient-credits (got ${empty.status} ${emptyBody.code ?? emptyBody.error ?? ''})`);
check(emptyBody.offer?.topUp === true && emptyBody.offer?.apiKeyIssued === false, 'top-up offer keeps the same key');
readOffer(empty, 'top-up offer');

// ── 5. Pay again on the same key ─────────────────────────────────────────
const topped = await payingFetch(BUILDS, { method: 'POST', headers: keyed, body: PROMPT });
const toppedBody = await topped.json().catch(() => ({}));
check(topped.status === 202, `top-up payment → 202 (got ${topped.status}: ${JSON.stringify(toppedBody).slice(0, 300)})`);
const second = toppedBody.x402 ?? {};
check(second.creditsGranted > 0 && second.apiKey === undefined, `${second.creditsGranted} credits added, no new key`);
check(second.transaction && second.transaction !== first.transaction, `second settlement ${second.transaction}`);
const status = await fetch(`${BUILDS}/${toppedBody.sessionId}/status`, { headers: { 'x-api-key': apiKey } });
check(status.ok, `the original key still reads the topped-up build (${status.status})`);

// ── 6. On-chain: the receiver got both payments ──────────────────────────
let receiverAfter = receiverBefore;
for (let i = 0; i < 15 && receiverAfter - receiverBefore < needed; i += 1) {
  await sleep(2000);
  receiverAfter = await usdcBalance(accept.payTo);
}
check(receiverAfter - receiverBefore >= needed, `receiver +${usd(receiverAfter - receiverBefore)} on Base Sepolia (expected ≥ ${usd(needed)})`);
say(`PASS payer ${usd(await usdcBalance(account.address))} left; txs ${first.transaction} ${second.transaction}`);
