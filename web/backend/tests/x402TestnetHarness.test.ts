/**
 * The Base Sepolia harness stands in for Convex, Redis and the build so the
 * testnet probe can exercise the real gate. These checks pin the journey the
 * probe expects (offer → key → insufficient-credits → top-up on the same key)
 * with a fake facilitator, and the guards that keep it off mainnet.
 */
import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
// @ts-ignore — plain JS module
import { createHarnessApp, harnessEnv } from '../scripts/x402-testnet-harness.mjs';

const PAY_TO = '0x336029A450F0136A855E14e5140F854fE603Ef3E';
const PAYER = '0xbe9960cB17c0C44C111AFE463B5c3C7348aB61b3';

/** Settles any request that carries a payment header; challenges the rest. */
function fakeFacilitator() {
  let tx = 0;
  return {
    async process(req: any) {
      const sig = req.headers['payment-signature'];
      if (!sig) {
        return { type: 'payment-error', response: { status: 402, headers: { 'PAYMENT-REQUIRED': 'offer' }, body: {} } };
      }
      if (sig === 'unfunded') {
        return { type: 'payment-error', failureCode: 'invalid_exact_evm_insufficient_balance', response: { status: 402, headers: { 'PAYMENT-RESPONSE': 'failed' }, body: {} } };
      }
      tx += 1;
      return {
        type: 'payment-verified',
        paymentRequirements: { network: 'eip155:84532', amount: '100000' },
        beforeHandlerSettlement: { flow: 'upfront', result: { success: true, payer: PAYER, transaction: `0xtx${tx}`, network: 'eip155:84532', amount: '100000' } },
      };
    },
    settlementHeaders: () => ({ 'PAYMENT-RESPONSE': 'receipt' }),
  };
}

let server: Server | null = null;
afterEach(() => { server?.close(); server = null; });

async function start(buildCost?: number) {
  const { app } = createHarnessApp({ env: { X402_PAY_TO: PAY_TO }, baseUrl: 'http://127.0.0.1', http: fakeFacilitator(), buildCost });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server!.once('listening', r));
  const url = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/v1/builds`;
  return (headers: Record<string, string> = {}) => fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ prompt: 'counter' }),
  });
}

describe('x402 testnet harness', () => {
  it('walks offer → paid key → insufficient-credits → top-up on the same key', async () => {
    const post = await start();

    const offer = await post();
    expect(offer.status).toBe(402);
    expect(offer.headers.get('payment-required')).toBe('offer');
    expect((await offer.json()).offer).toMatchObject({ price: '$0.10', network: 'eip155:84532', credits: 100, apiKeyIssued: true });

    const paid = await post({ 'payment-signature': 'sig1' });
    expect(paid.status).toBe(202);
    const { x402 } = await paid.json();
    expect(x402).toMatchObject({ creditsGranted: 100, payer: PAYER.toLowerCase(), transaction: '0xtx1' });
    expect(x402.apiKey).toMatch(/^cb_test_/);

    // The paid build spent the payment's credits: the key now meets the top-up challenge.
    const empty = await post({ 'x-api-key': x402.apiKey });
    expect(empty.status).toBe(402);
    expect(await empty.json()).toMatchObject({ code: 'insufficient-credits', offer: { topUp: true, apiKeyIssued: false } });

    const topped = await post({ 'x-api-key': x402.apiKey, 'payment-signature': 'sig2' });
    expect(topped.status).toBe(202);
    const second = (await topped.json()).x402;
    expect(second).toMatchObject({ creditsGranted: 100, transaction: '0xtx2' });
    expect(second.apiKey).toBeUndefined();

    expect((await post({ 'x-api-key': 'cb_test_unknown' })).status).toBe(401);
  });

  it('answers an unfunded payment with payment_failed and the offer again', async () => {
    const post = await start();
    const res = await post({ 'payment-signature': 'unfunded' });
    expect(res.status).toBe(402);
    expect(res.headers.get('payment-required')).toBe('offer');
    expect(await res.json()).toMatchObject({ error: 'payment_failed', reason: 'insufficient_balance' });
  });

  it('hands back the key and a top-up offer when one payment does not cover a build', async () => {
    const post = await start(150);
    const paid = await post({ 'payment-signature': 'sig1' });
    expect(paid.status).toBe(402);
    expect(paid.headers.get('payment-required')).toBe('offer');
    const body = await paid.json();
    expect(body).toMatchObject({ code: 'insufficient-credits', creditsRemaining: 100, offer: { topUp: true } });
    expect(body.x402.apiKey).toMatch(/^cb_test_/);

    const topped = await post({ 'x-api-key': body.x402.apiKey, 'payment-signature': 'sig2' });
    expect(topped.status).toBe(202);
    expect((await topped.json()).x402).toMatchObject({ creditsGranted: 100, creditsBalance: 200 });
  });

  it('refuses mainnet and CDP credentials', () => {
    expect(() => harnessEnv({ X402_PAY_TO: PAY_TO, X402_NETWORK: 'eip155:8453' })).toThrow(/only runs on eip155:84532/);
    expect(() => harnessEnv({ X402_PAY_TO: PAY_TO, CDP_API_KEY_ID: 'id' })).toThrow(/CDP keys/);
    expect(() => createHarnessApp({ env: {}, baseUrl: 'http://127.0.0.1', http: fakeFacilitator() })).toThrow(/X402_PAY_TO/);
  });
});
