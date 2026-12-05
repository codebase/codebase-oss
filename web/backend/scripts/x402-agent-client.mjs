#!/usr/bin/env node
/**
 * Pay for a Codebase build with x402 and follow it to a live preview — the
 * whole agent journey with no account and no API key up front.
 *
 *   X402_PRIVATE_KEY=0x… node scripts/x402-agent-client.mjs "A habit tracker with streaks"
 *
 * Environment:
 *   X402_PRIVATE_KEY   wallet holding USDC on the network the server quotes
 *                      (Base Sepolia for the testnet facilitator; faucet USDC
 *                      from faucet.circle.com). Never a key that holds more
 *                      than you are willing to spend.
 *   CODEBASE_BASE_URL  default https://codebase.design
 *   X402_DRY_RUN=1     only print the 402 offer; pay nothing.
 *
 * Flow: POST /api/v1/builds without credentials → 402 with PAYMENT-REQUIRED →
 * sign an EIP-3009 USDC authorization → retry → the server settles it before
 * starting the build and answers with sessionId + an API key for the rest.
 */
import { privateKeyToAccount } from 'viem/accounts';
import { toClientEvmSigner } from '@x402/evm';
import { registerExactEvmScheme } from '@x402/evm/exact/client';
import { x402Client, wrapFetchWithPayment, decodePaymentResponseHeader } from '@x402/fetch';
import { decodePaymentRequiredHeader } from '@x402/core/http';

const BASE = (process.env.CODEBASE_BASE_URL || 'https://codebase.design').replace(/\/+$/, '');
const prompt = process.argv.slice(2).join(' ').trim() || 'A single-page tip calculator with a bill input and tip buttons';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// 1. See the offer.
const unpaid = await fetch(`${BASE}/api/v1/builds`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ prompt }),
});
if (unpaid.status !== 402) {
  console.error(`expected 402, got ${unpaid.status}: ${(await unpaid.text()).slice(0, 300)}`);
  process.exit(1);
}
const offer = await unpaid.json();
const required = decodePaymentRequiredHeader(unpaid.headers.get('payment-required'));
say('offer', JSON.stringify(offer.offer), 'accepts', required.accepts.map((a) => `${a.network} ${a.amount} ${a.asset}`).join(' | '));
if (process.env.X402_DRY_RUN) process.exit(0);

// 2. Pay and build.
const pk = process.env.X402_PRIVATE_KEY;
if (!pk) { console.error('X402_PRIVATE_KEY is required to pay (set X402_DRY_RUN=1 to only look)'); process.exit(2); }
const account = privateKeyToAccount(pk);
say('paying from', account.address);
const client = new x402Client();
registerExactEvmScheme(client, { signer: toClientEvmSigner(account) });
const payingFetch = wrapFetchWithPayment(fetch, client);

const paid = await payingFetch(`${BASE}/api/v1/builds`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': `x402-${Date.now()}` },
  body: JSON.stringify({ prompt }),
});
const body = await paid.json();
if (!paid.ok) { console.error(`build request failed ${paid.status}:`, JSON.stringify(body).slice(0, 400)); process.exit(1); }
const receipt = paid.headers.get('payment-response');
if (receipt) { const r = decodePaymentResponseHeader(receipt); say('settled', r.transaction, 'on', r.network); }
const { sessionId, x402 } = body;
say('accepted', sessionId, 'credits', x402?.creditsGranted, 'balance', x402?.creditsBalance, 'key', x402?.apiKey ? `${x402.apiKey.slice(0, 12)}…` : '(none)');
if (!x402?.apiKey) process.exit(1);

// 3. Follow the build like any key holder.
const auth = { 'x-api-key': x402.apiKey };
for (let i = 0; i < 180; i += 1) {
  const res = await fetch(`${BASE}/api/v1/builds/${sessionId}/status`, { headers: auth });
  const status = await res.json();
  if (['completed', 'failed', 'cancelled', 'rejected'].includes(status.status)) {
    say(status.status, status.previewUrl || '', status.failure ? JSON.stringify(status.failure).slice(0, 200) : '');
    process.exit(status.status === 'completed' ? 0 : 1);
  }
  if (i % 6 === 0) say(status.status, status.phase || '', status.previewUrl || '');
  await sleep(5000);
}
console.error('timed out waiting for the build');
process.exit(1);
